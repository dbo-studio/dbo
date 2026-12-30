import { expect, test } from "@playwright/test";
import { type DbEngine, getDbConfig } from "../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../fixtures/uniqueSuffix";
import { ConnectionPage, SettingsPage, SqlEditorPage } from "../pages";
import { ensureSqliteDbFile, removeSqliteDbFile } from "./objectFormSqliteLifecycle";
import { withConnectionCleanup } from "./safeCleanup";

const CHECK = "**/api/query/check";

/** The database judges the statement at the cursor before it runs, and typing alone changes nothing. */
export function defineLiveCheckTests(engine: DbEngine): void {
  test.describe(`Live check ${engine}`, () => {
    test("mistakes show before a run, and nothing that is only typed runs", async ({ page }, testInfo) => {
      const suffix = uniqueTestSuffix(testInfo);
      const connectionName = `live-check-${engine}-${suffix}`;
      const dbPath = `/tmp/dbo-e2e-live-check-${suffix}.db`;
      const table = `e2e_live_${suffix.replace(/\W/g, "_")}`;
      const editor = new SqlEditorPage(page);
      const marked = (): Promise<string[]> => editor.markedWords("live-check");

      /** Types the statement and waits for the database's verdict on it. */
      const check = async (sql: string): Promise<{ error?: string }> => {
        const answered = page.waitForResponse(
          (response) => response.url().endsWith("/api/query/check") && response.request().postDataJSON().query === sql,
        );
        await editor.typeQuery(sql);
        return (await (await answered).json()).data;
      };
      const rows = async (): Promise<unknown[]> => {
        const answered = page.waitForResponse("**/api/query/raw");
        await editor.typeQuery(`SELECT id, name FROM ${table} ORDER BY id`);
        await editor.clickRun();
        const { data } = await (await answered).json();
        expect(data.error).toBeUndefined();
        return data.data;
      };

      await withConnectionCleanup(page, connectionName, async () => {
        try {
          if (engine === "sqlite") ensureSqliteDbFile(dbPath);
          const connectionPage = new ConnectionPage(page);
          await connectionPage.goto();
          await connectionPage.waitForReady();
          const config = getDbConfig(engine, connectionName, dbPath);
          await connectionPage.setupConnection(engine === "mssql" ? { ...config, database: "tempdb" } : config);
          await editor.open();
          const storage = engine === "clickhouse" ? " ENGINE = MergeTree ORDER BY id" : "";
          await editor.typeAndRun(
            `CREATE TABLE ${table} (id int, name varchar(20))${storage}; INSERT INTO ${table} (id, name) VALUES (1, 'a'), (2, 'b')`,
          );
          const before = await rows();
          expect(before).toHaveLength(2);

          await test.step("Statements that write are accepted and change nothing", async () => {
            for (const sql of [
              `INSERT INTO ${table} (id, name) VALUES (3, 'c')`,
              `INSERT INTO ${table} (id, name) SELECT id, name FROM ${table}`,
              ...(engine === "clickhouse" ? [] : [`UPDATE ${table} SET name = 'z' WHERE id = 1`]),
              `DELETE FROM ${table} WHERE id = 1`,
              `DROP TABLE ${table}`,
            ]) {
              expect(await check(sql)).toEqual({});
            }
            expect(await rows()).toEqual(before);
          });

          await test.step("A wrong name is marked where it stands, without a run", async () => {
            const { error } = await check(`SELECT id, nmae FROM ${table} WHERE id = 1`);
            expect(error).toContain("nmae");
            await expect.poll(marked).toEqual(["nmae"]);
            await expect(page.getByTestId("sql-problems")).toHaveText("1 problem");
            await editor.typeQuery(`SELECT id, name FROM ${table} WHERE id = 1`);
            await expect.poll(marked).toEqual([]);
          });

          if (engine === "sqlite") await switches(check);
        } finally {
          if (engine === "sqlite") {
            removeSqliteDbFile(dbPath);
          } else {
            await editor.typeQuery(`DROP TABLE ${table}`).catch(() => undefined);
            await editor.runQuery().catch(() => undefined);
          }
        }
      });

      /** What turns the check off is the same for every engine. */
      async function switches(ask: typeof check): Promise<void> {
        const asked: string[] = [];
        await page.route(CHECK, async (route) => {
          asked.push(route.request().postDataJSON().query);
          await route.continue();
        });
        const expectNoCheck = async (sql: string): Promise<void> => {
          asked.length = 0;
          await editor.typeQuery(sql);
          await editor.expectQuietFor(async () => asked, 2500);
        };

        await test.step("A statement that depends on an earlier one is left alone", async () => {
          const dependent = "SELECT id FROM later_one";
          await editor.typeQuery(`CREATE TABLE later_one (id int);\n${dependent}`);
          await editor.select(dependent);
          await editor.expectQuietFor(async () => asked.filter((sql) => sql === dependent), 2500);
        });

        await test.step("The error waits while its words are being typed", async () => {
          await editor.typeQuery("");
          await editor.focus();
          const answered = page.waitForResponse(CHECK);
          await page.keyboard.type(`SELECT nofunc`);
          expect((await (await answered).json()).data.error).toContain("nofunc");
          await editor.expectQuietFor(marked, 500);
          await page.keyboard.press("Home");
          await expect.poll(marked).toEqual(["nofunc"]);
        });

        await test.step("An open transaction is left alone", async () => {
          await page.getByTestId("transaction-begin").click();
          await expect(page.getByTestId("transaction-rollback")).toBeVisible();
          await expectNoCheck("SELECT 1, tx_wrong");
          await page.getByTestId("transaction-rollback").click();
          await expect(page.getByTestId("transaction-rollback")).toHaveCount(0);
        });

        await test.step("The setting turns it off", async () => {
          const settings = new SettingsPage(page);
          await settings.open();
          await settings.selectLiveCheck("Off");
          await settings.close();
          await expectNoCheck("SELECT 1, off_wrong");
          await settings.open();
          await settings.selectLiveCheck("Except production");
          await settings.close();
          expect((await ask("SELECT 1, on_wrong")).error).toContain("on_wrong");
        });

        await test.step("A production connection is left alone unless asked for", async () => {
          const api = process.env.PLAYWRIGHT_API_URL ?? "";
          const headers = { "X-Client-Mode": "web" };
          const list = await (await page.request.get(`${api}/connections`, { headers })).json();
          const { id } = list.data.find(({ name }: { name: string }) => name === connectionName);
          const patched = await page.request.patch(`${api}/connections/${id}`, { data: { env: "prod" }, headers });
          expect(patched.ok(), await patched.text()).toBe(true);
          await page.reload();
          await expect(editor.editor).toBeVisible();
          await expectNoCheck("SELECT 1, prod_wrong");
          const settings = new SettingsPage(page);
          await settings.open();
          await settings.selectLiveCheck("All connections");
          await settings.close();
          expect((await ask("SELECT 1, asked_wrong")).error).toContain("asked_wrong");
        });
      }
    });
  });
}
