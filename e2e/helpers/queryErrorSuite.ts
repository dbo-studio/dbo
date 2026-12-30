import { expect, test } from "@playwright/test";
import { type DbEngine, getDbConfig } from "../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../fixtures/uniqueSuffix";
import { ConnectionPage, SqlEditorPage } from "../pages";
import { ensureSqliteDbFile, removeSqliteDbFile } from "./objectFormSqliteLifecycle";
import { withConnectionCleanup } from "./safeCleanup";

const WRONG_TABLE = "SELECT 1;\n-- سلام 😀; a comment\nSELECT *\nFROM no_such_table;\nSELECT 2";
const WRONG_COLUMN = "SELECT 'é 😀', nope FROM (SELECT 1 AS id) t";

/** A failed run marks the words the database refused. */
export function defineQueryErrorTests(engine: DbEngine): void {
  test.describe(`Query error place ${engine}`, () => {
    test("a failed run marks the exact words in the editor", async ({ page }, testInfo) => {
      const suffix = uniqueTestSuffix(testInfo);
      const connectionName = `query-error-${engine}-${suffix}`;
      const dbPath = `/tmp/dbo-e2e-query-error-${suffix}.db`;
      const editor = new SqlEditorPage(page);
      const goTo = page.getByTestId("query-error-locate");

      await withConnectionCleanup(page, connectionName, async () => {
        try {
          if (engine === "sqlite") ensureSqliteDbFile(dbPath);
          const connectionPage = new ConnectionPage(page);
          await connectionPage.goto();
          await connectionPage.waitForReady();
          const config = getDbConfig(engine, connectionName, dbPath);
          // Nothing here needs the sample tables, and tempdb is always there.
          await connectionPage.setupConnection(engine === "mssql" ? { ...config, database: "tempdb" } : config);
          await editor.open();

          await test.step("The wrong table of a script is marked, and nothing else", async () => {
            await editor.typeQuery(WRONG_TABLE);
            await editor.runQuery();
            await expect(page.getByTestId("query-error")).toContainText("statement 2 of 3");
            await expect.poll(() => editor.queryErrorWords()).toEqual(["no_such_table"]);
          });

          await test.step("Hovering it shows the database's message", async () => {
            // The underline lies beneath the text, which takes the pointer.
            await page.locator(".squiggly-error").first().hover({ force: true });
            await expect(page.locator(".monaco-hover").getByText(/statement 2 of 3/)).toBeVisible();
          });

          await test.step("The error leads to the place", async () => {
            await expect(goTo).toHaveText("Go to line 4");
            await goTo.click();
            expect(await editor.selectedText()).toBe("no_such_table");
          });

          await test.step("The mark follows other edits and goes with an edit of its statement", async () => {
            await editor.typeQuery(`SELECT 0;\n${WRONG_TABLE}`);
            await expect.poll(() => editor.queryErrorWords()).toEqual(["no_such_table"]);
            await expect(goTo).toHaveText("Go to line 5");
            await editor.typeQuery(WRONG_TABLE.replace("no_such_table", "no_such_tables"));
            await expect.poll(() => editor.queryErrorWords()).toEqual([]);
            await expect(goTo).toHaveCount(0);
          });

          const text = `SELECT 5 AS five;\n${WRONG_COLUMN};\nSELECT 6`;
          await test.step("Running a selection marks its place in the whole text", async () => {
            await editor.typeQuery(text);
            await editor.select(WRONG_COLUMN);
            await editor.runQuery();
            await expect.poll(() => editor.queryErrorWords()).toEqual(["nope"]);
          });

          await test.step("The text outside the selection survives a tab switch, and so does the mark", async () => {
            const tabs = page.getByTestId("workspace-tab-icon-query");
            await page.getByRole("button", { name: "sql", exact: true }).click();
            await expect(tabs).toHaveCount(2);
            await expect.poll(() => editor.getMonacoValue()).toBe("");
            await tabs.nth(0).click();
            await expect.poll(() => editor.getMonacoValue()).toBe(text);
            await expect.poll(() => editor.queryErrorWords()).toEqual(["nope"]);
          });

          await test.step("Refresh repeats the selection that ran, not the whole text", async () => {
            await editor.select("SELECT 5 AS five");
            await editor.runQuery();
            await expect(page.getByTestId("query-error")).toHaveCount(0);
            await expect.poll(() => editor.queryErrorWords()).toEqual([]);
            const repeated = page.waitForRequest("**/api/query/raw");
            await page.getByRole("button", { name: "refresh", exact: true }).click();
            expect((await repeated).postDataJSON().query).toBe("SELECT 5 AS five");
          });
        } finally {
          if (engine === "sqlite") removeSqliteDbFile(dbPath);
        }
      });
    });
  });
}
