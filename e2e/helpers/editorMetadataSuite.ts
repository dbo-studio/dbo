import { expect, test } from "@playwright/test";
import { type DbEngine, getDbConfig } from "../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../fixtures/uniqueSuffix";
import { ConnectionPage, SqlEditorPage } from "../pages";
import { ensureSqliteDbFile, removeSqliteDbFile } from "./objectFormSqliteLifecycle";
import { withConnectionCleanup } from "./safeCleanup";

type Tables = { customers: string; orders: string };

/** The two tables, with comments where the engine has them and a foreign key where it has those. */
function createSql(engine: DbEngine, { customers, orders }: Tables): string[] {
  switch (engine) {
    case "postgresql":
      return [
        `CREATE TABLE ${customers} (id int PRIMARY KEY, name varchar(40) NOT NULL)`,
        `COMMENT ON TABLE ${customers} IS 'who buys'`,
        `COMMENT ON COLUMN ${customers}.name IS 'full *name*'`,
        `CREATE TABLE ${orders} (id int PRIMARY KEY, customer_id int REFERENCES ${customers}(id))`,
      ];
    case "mysql":
      return [
        `CREATE TABLE ${customers} (id int PRIMARY KEY, name varchar(40) NOT NULL COMMENT 'full *name*') COMMENT 'who buys'`,
        `CREATE TABLE ${orders} (id int PRIMARY KEY, customer_id int, FOREIGN KEY (customer_id) REFERENCES ${customers}(id))`,
      ];
    case "mssql":
      return [
        `CREATE TABLE ${customers} (id int PRIMARY KEY, name varchar(40) NOT NULL)`,
        `EXEC sp_addextendedproperty 'MS_Description', 'who buys', 'SCHEMA', 'dbo', 'TABLE', '${customers}'`,
        `EXEC sp_addextendedproperty 'MS_Description', 'full *name*', 'SCHEMA', 'dbo', 'TABLE', '${customers}', 'COLUMN', 'name'`,
        `CREATE TABLE ${orders} (id int PRIMARY KEY, customer_id int REFERENCES ${customers}(id))`,
      ];
    case "clickhouse":
      return [
        `CREATE TABLE ${customers} (id Int32, name String COMMENT 'full *name*') ENGINE = MergeTree ORDER BY id COMMENT 'who buys'`,
        `CREATE TABLE ${orders} (id Int32, customer_id Int32) ENGINE = MergeTree ORDER BY id`,
      ];
    case "sqlite":
      return [
        `CREATE TABLE ${customers} (id int PRIMARY KEY, name varchar(40) NOT NULL)`,
        `CREATE TABLE ${orders} (id int PRIMARY KEY, customer_id int REFERENCES ${customers}(id))`,
      ];
  }
}

/** What the editor tells about tables and columns: hover, types in the list, join conditions. */
export function defineEditorMetadataTests(engine: DbEngine): void {
  test.describe(`Editor metadata ${engine}`, () => {
    test("hover, column types and join conditions come from the live tables", async ({ page }, testInfo) => {
      const suffix = uniqueTestSuffix(testInfo).replace(/\W/g, "_").toLowerCase();
      const tables = { customers: `meta_c_${suffix}`, orders: `meta_o_${suffix}` };
      const connectionName = `editor-metadata-${engine}-${suffix}`;
      const dbPath = `/tmp/dbo-e2e-editor-metadata-${suffix}.db`;
      const editor = new SqlEditorPage(page);
      const hover = page.locator(".monaco-hover:visible");
      const hasComments = engine !== "sqlite";
      const hasKeys = engine !== "clickhouse";

      const asked: string[] = [];
      page.on("request", (request) => {
        const url = new URL(request.url());
        if (url.pathname.endsWith("/query/table")) asked.push(url.searchParams.get("table") ?? "");
      });

      await withConnectionCleanup(page, connectionName, async () => {
        if (engine === "sqlite") ensureSqliteDbFile(dbPath);
        const connectionPage = new ConnectionPage(page);
        await connectionPage.goto();
        await connectionPage.waitForReady();
        const config = getDbConfig(engine, connectionName, dbPath);
        const database = engine === "mssql" ? "tempdb" : engine === "clickhouse" ? "default" : config.database;
        await connectionPage.setupConnection({ ...config, database });
        await editor.open();
        if (engine === "postgresql") await editor.selectContext("default", "public");
        if (engine === "mysql") await editor.selectContext("default");

        try {
          for (const sql of createSql(engine, tables)) {
            await editor.typeQuery(sql);
            await editor.runQuery();
            await expect(page.getByTestId("query-error")).toHaveCount(0);
          }
          await editor.refreshCatalog();

          await test.step("Hovering a table shows its columns, keys and comment", async () => {
            await editor.typeQuery(`SELECT o.id, c.name FROM ${tables.orders} o JOIN ${tables.customers} c ON 1 = 1`);
            await editor.hoverWord(tables.customers);
            await expect(hover).toContainText(/name\s+(varchar|character varying|String)/i);
            if (hasComments) await expect(hover).toContainText("who buys");
          });

          await test.step("Hovering a column shows its type, and its comment as written", async () => {
            await editor.hoverWord("c.name", 3);
            await expect(hover).toContainText(new RegExp(`${tables.customers}\\.name (varchar|character varying|String)`, "i"));
            if (hasComments) await expect(hover).toContainText("full *name*");
          });

          await test.step("A table is read once", async () => {
            await editor.hoverWord(tables.orders);
            await expect(hover).toContainText("customer_id");
            await editor.hoverWord(tables.customers);
            await expect(hover).toContainText(/name\s+(varchar|character varying|String)/i);
            expect([...asked].sort()).toEqual([tables.customers, tables.orders]);
          });

          await test.step("The list shows types and keys", async () => {
            await editor.typeQuery("");
            await editor.focus();
            await page.keyboard.type(`select * from ${tables.orders} o where o.cust`);
            await expect(editor.suggestions.filter({ hasText: "customer_id" })).toContainText(
              hasKeys ? /int(eger)? FK/i : /Int32/,
            );
          });

          if (hasKeys) {
            await test.step("ON offers the foreign key", async () => {
              await editor.typeQuery("");
              await editor.focus();
              await page.keyboard.type(`select * from ${tables.orders} o join ${tables.customers} c on `);
              await expect(editor.suggestions.first()).toContainText("o.customer_id = c.id");
              // After a space the list offers without choosing.
              await page.keyboard.press("ArrowDown");
              await page.keyboard.press("Enter");
              await expect.poll(() => editor.getMonacoValue()).toMatch(/ on o\.customer_id = c\.id$/);
            });
          }

          await test.step("Changing a table from the editor refreshes what hover says", async () => {
            const type = engine === "clickhouse" ? "Int32" : "int";
            const add = engine === "mssql" ? "ADD" : "ADD COLUMN";
            await editor.typeQuery(`ALTER TABLE ${tables.orders} ${add} added_later ${type}`);
            await editor.runQuery();
            await editor.typeQuery(`SELECT * FROM ${tables.orders}`);
            await editor.hoverWord(tables.orders);
            await expect(hover).toContainText("added_later");
          });
        } finally {
          for (const table of [tables.orders, tables.customers]) {
            await editor.typeQuery(`DROP TABLE IF EXISTS ${table}`);
            await editor.runQuery();
          }
        }
      }).finally(() => {
        if (engine === "sqlite") removeSqliteDbFile(dbPath);
      });
    });
  });
}
