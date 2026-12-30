import { expect, test } from "@playwright/test";
import { getDbConfig } from "../../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import { ensureSqliteDbFile, removeSqliteDbFile } from "../../helpers/objectFormSqliteLifecycle";
import { withConnectionCleanup } from "../../helpers/safeCleanup";
import { ConnectionPage, SqlEditorPage } from "../../pages";

/** SQL that is right in every engine, with the shapes that are easy to misread. */
const VALID = [
  "SELECT id, name FROM customers",
  "SELECT c.*, count(o.id) AS n FROM customers c LEFT JOIN orders o ON o.customer_id = c.id GROUP BY c.id ORDER BY n",
  "SELECT id FROM customers WHERE EXISTS (SELECT 1 FROM orders WHERE customer_id = customers.id)",
  "WITH t(x, y) AS (SELECT id, total FROM orders) SELECT x, y FROM t WHERE x > 0",
  "SELECT id AS key FROM customers UNION SELECT customer_id FROM orders ORDER BY key",
  "SELECT CASE WHEN total > 5 THEN 'big' ELSE 'small' END size FROM orders",
  "INSERT INTO customers (id, name) VALUES (1, 'a, b'), (2, upper('c'))",
  "INSERT INTO orders (id, customer_id) SELECT id, id FROM customers",
  "UPDATE customers SET name = NULL WHERE id = 1",
  "SELECT a.id FROM customers a JOIN orders b WHERE a.id = b.customer_id",
  "SELECT rowid, twice FROM orders",
  "INSERT INTO customers (id, name) VALUES (1, 'z') ON CONFLICT (id) DO UPDATE SET name = excluded.name",
];

/** The query, the marked words, and the text after its first correction. */
const MISTAKES: Array<[string, string, string?]> = [
  ["selec id from customers", "selec", "select id from customers"],
  ["SELECT id FROM custmers", "custmers", "SELECT id FROM customers"],
  ["SELECT nmae FROM customers", "nmae", "SELECT name FROM customers"],
  ["SELECT c.id FROM customers x", "c", undefined],
  ["SELECT id FROM customers c JOIN orders o ON o.customer_id = c.id", "id", "SELECT c.id FROM customers c JOIN orders o ON o.customer_id = c.id"],
  ["SELECT id FROM customers WHERE name = NULL", "= NULL", "SELECT id FROM customers WHERE name IS NULL"],
  ["INSERT INTO customers (id, name) VALUES (1)", "(1)"],
  ["DELETE FROM customers", "DELETE"],
  ["UPDATE customers SET name = 'x'", "UPDATE"],
  ["SELECT c.id FROM customers c JOIN orders o", "JOIN"],
];

test.describe("Editor linter SQLite", () => {
  test("mistakes are marked with a correction, and valid SQL stays clean", async ({ page }, testInfo) => {
    const suffix = uniqueTestSuffix(testInfo);
    const connectionName = `editor-linter-${suffix}`;
    const dbPath = `/tmp/dbo-e2e-editor-linter-${suffix}.db`;
    const editor = new SqlEditorPage(page);
    const problems = page.getByTestId("sql-problems");

    await withConnectionCleanup(page, connectionName, async () => {
      try {
        ensureSqliteDbFile(dbPath);
        const connectionPage = new ConnectionPage(page);
        await connectionPage.goto();
        await connectionPage.waitForReady();
        await connectionPage.setupConnection(getDbConfig("sqlite", connectionName, dbPath));
        await editor.open();
        await editor.typeQuery(
          "CREATE TABLE customers (id integer PRIMARY KEY, name text);" +
            "CREATE TABLE orders (id integer PRIMARY KEY, customer_id int, total real, twice real GENERATED ALWAYS AS (total * 2))",
        );
        await editor.runQuery();
        await editor.refreshCatalog();

        for (const [sql, words, fixed] of MISTAKES) {
          await test.step(sql, async () => {
            await editor.typeQuery(sql);
            await expect.poll(() => editor.markedWords("sql-validator")).toEqual([words]);
            await expect(problems).toHaveText("1 problem");
            if (!fixed) return;
            await editor.select(words);
            await editor.quickFix();
            await expect.poll(() => editor.getMonacoValue()).toBe(fixed);
            await expect(problems).toHaveCount(0);
          });
        }

        await test.step("Every statement is checked, not only the one at the cursor", async () => {
          await editor.typeQuery("SELECT nmae FROM customers;\nSELECT id FROM custmers;\nSELECT 1");
          await expect.poll(() => editor.markedWords("sql-validator")).toEqual(["nmae", "custmers"]);
          await expect(problems).toHaveText("2 problems");
        });

        await test.step("The database accepts these, so nothing is marked", async () => {
          for (const sql of VALID) {
            await editor.typeQuery(sql);
            await editor.runQuery();
            await expect(page.getByTestId("query-error")).toHaveCount(0);
          }
          // A mistake at the end proves the whole text was checked.
          await editor.typeQuery(`${VALID.join(";\n")};\nSELECT nmae FROM customers`);
          await expect.poll(() => editor.markedWords("sql-validator")).toEqual(["nmae"]);
        });

        await test.step("A name is left alone while it is being typed", async () => {
          await editor.typeQuery("");
          await expect(problems).toHaveCount(0);
          await editor.focus();
          await page.keyboard.type("SELECT id FROM custom");
          await page.keyboard.press("Escape");
          await editor.expectQuietFor(() => editor.markedWords("sql-validator"));
          await page.keyboard.type("x WHERE id = 1");
          await expect.poll(() => editor.markedWords("sql-validator")).toEqual(["customx"]);
        });
      } finally {
        removeSqliteDbFile(dbPath);
      }
    });
  });
});
