import { createTableSql } from "./ddl";
import { expect, test } from "@playwright/test";
import { getDbConfig, type DbEngine } from "../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../fixtures/uniqueSuffix";
import { ConnectionPage, BoardsPage, ObjectTreePage } from "../pages";

import { withConnectionCleanup } from "./safeCleanup";

/** Exercise time bucketing and driver-specific identifier quoting through the visual editor. */
export function defineReportBuilderTests(
  engine: Exclude<DbEngine, "sqlite">,
): void {
  test(
    "group report rows by month on " + engine,
    async ({ page }, testInfo) => {
      test.setTimeout(120000);
      const suffix = uniqueTestSuffix(testInfo).replace(/[^a-z0-9_]/gi, "_");
      const table = "monthly_" + suffix;
      const connectionName = "monthly-" + suffix;
      await withConnectionCleanup(page, connectionName, async () => {
        const connectionPage = new ConnectionPage(page);
        const tree = new ObjectTreePage(page);
        const boards = new BoardsPage(page);
        await connectionPage.goto();
        await connectionPage.waitForReady();
        await connectionPage.setupConnection(
          getDbConfig(engine, connectionName),
        );
        await tree.waitForTreeLoad();
        const connectionId = (
          await (await page.request.get("/api/connections")).json()
        ).data.find((row: { name: string }) => row.name === connectionName).id;
        const raw = (query: string) =>
          page.request.post("/api/query/raw", {
            data: { connectionId, query, backgroundAfterSeconds: 0 },
          });
        await expect(
          await raw(
            createTableSql(engine, table, [
              "region VARCHAR(24)",
              "sold_at DATE",
              "amount INTEGER",
            ]),
          ),
        ).toBeOK();
        try {
          await expect(
            await raw(
              `INSERT INTO ${table} VALUES ('north','2025-03-11',11),('north','2025-03-22',12),('west','2025-04-15',19)`,
            ),
          ).toBeOK();
          await page.reload();
          await tree.waitForTreeLoad();
          const editor = page.getByTestId("ai-report-editor");
          const choose = async (id: string, label: string | RegExp) => {
            await page
              .getByTestId("builder-" + id)
              .getByRole("combobox")
              .click();
            await page
              .getByRole("option", {
                name: label,
                exact: typeof label === "string",
              })
              .click();
          };

          await boards.newReport();
          await editor.getByTestId("report-build").click();
          await choose("source", table);
          await page.getByTestId("builder-add-rule").click();
          await choose("filter-field", "region");
          await page.getByTestId("builder-value").fill("north");
          await choose("groups", "sold_at");
          await choose("bucket", "month");
          await page.getByTestId("builder-add-measure").click();
          await choose("aggregate", "SUM");
          await choose("measure", "amount");
          await choose("sort", "sum_amount");
          await page.getByTestId("builder-limit").fill("10");
          const preview = page.getByTestId("builder-sql");
          await expect(preview).toContainText("GROUP BY");
          await expect(preview).toContainText("{{filter_1}}");
          await expect(preview).not.toContainText("north");
          await expect(preview).toContainText(
            engine === "mssql" ? "TOP (10)" : "LIMIT 10",
          );
          await page.getByTestId("builder-apply").click();
          await expect(editor.getByTestId("param-filter_1")).toHaveValue(
            "north",
          );
          await editor.getByTestId("report-view-table").click();
          const grid = editor.getByTestId("ai-result-grid");
          await expect(grid).toContainText("23");
          await expect(grid.getByRole("row")).toHaveCount(2);
        } finally {
          await expect(await raw(`DROP TABLE IF EXISTS ${table}`)).toBeOK();
        }
      });
    },
  );
}
