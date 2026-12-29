import { SqlEditorPage } from "../../pages/SqlEditorPage";
import { expect, test } from "@playwright/test";

import { getDbConfig } from "../../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import {
  ensureSqliteDbFile,
  removeSqliteDbFile,
} from "../../helpers/objectFormSqliteLifecycle";
import { withConnectionCleanup } from "../../helpers/safeCleanup";
import { BoardsPage, ConnectionPage, ObjectTreePage } from "../../pages";

test("preview SQL, switch views, format and save a draft", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const suffix = uniqueTestSuffix(testInfo).replace(/[^a-z0-9_]/gi, "_");
  const connectionName = `report-builder-${suffix}`;
  const dbPath = `/tmp/dbo-e2e-report-builder-${suffix}.db`;
  ensureSqliteDbFile(dbPath);

  try {
    await withConnectionCleanup(page, connectionName, async () => {
      const connectionPage = new ConnectionPage(page);
      const tree = new ObjectTreePage(page);
      const boards = new BoardsPage(page);

      await connectionPage.goto();
      await connectionPage.waitForReady();
      await connectionPage.setupConnection(
        getDbConfig("sqlite", connectionName, dbPath),
      );
      await tree.waitForTreeLoad();

      const ids = (await (await page.request.get("/api/connections")).json())
        .data as { id: number; name: string }[];
      const connectionId = ids.find((item) => item.name === connectionName)!.id;
      const raw = async (query: string) => {
        const response = await page.request.post("/api/query/raw", {
          data: { connectionId, query },
        });
        expect(response.ok(), query).toBeTruthy();
      };
      const sales = `orders_${suffix}`;
      const teams = `teams_${suffix}`;
      const view = `recent_${suffix}`;
      await test.step("Create related tables and a view with a reserved column name", async () => {
        await raw(
          `CREATE TABLE ${teams} (id INTEGER PRIMARY KEY, region TEXT)`,
        );
        await raw(
          `CREATE TABLE ${sales} (team_id INTEGER REFERENCES ${teams}(id), sold_at TEXT, "order" INTEGER)`,
        );
        await raw(`INSERT INTO ${teams} VALUES(1,'north'),(2,'west')`);
        await raw(
          `INSERT INTO ${sales} VALUES(1,'2025-03-15',11),(1,'2025-03-18',12),(2,'2025-04-02',19)`,
        );
        await raw(
          `CREATE VIEW ${view} AS SELECT sold_at,"order" FROM ${sales}`,
        );
      });

      const creates: string[] = [];
      page.on("request", (request) => {
        if (
          request.method() === "POST" &&
          new URL(request.url()).pathname === "/api/questions"
        )
          creates.push(request.url());
      });
      await test.step("Save as report previews the editor SQL without creating a record", async () => {
        const editor = new SqlEditorPage(page);
        await editor.open();
        await editor.typeQuery("SELECT 321 AS total");
        const action = page.getByTestId("save-as-report");
        if (!(await action.isVisible()))
          await page.getByTestId("editor-more-actions").click();
        await action.click();
        await expect(
          page.getByTestId("question-tab").getByTestId("ai-chart"),
        ).toContainText("321");
        expect(creates).toHaveLength(0);
      });

      await test.step("Switch to the table and format the metric as currency", async () => {
        await page.getByTestId("report-view-table").click();
        await expect(page.getByTestId("ai-result-grid")).toBeVisible();
        await page.getByTestId("report-view-chart").click();
        await page.getByTestId("report-format").getByRole("combobox").click();
        await page
          .getByRole("option", { name: "Currency", exact: true })
          .click();
        await expect(
          page.getByTestId("question-tab").getByTestId("ai-chart"),
        ).toContainText("$");
      });

      await test.step("Save the draft exactly once", async () => {
        const name = `Revenue ${suffix}`;
        await page.getByTestId("ai-report-title").fill(name);
        await page.getByTestId("ai-report-save-canvas").click();
        await boards.open();
        await expect(boards.item(name)).toBeVisible();
        expect(creates).toHaveLength(1);
      });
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
      await test.step("Select a declared key, filter its column and aggregate into monthly buckets", async () => {
        await boards.newReport();
        await editor.getByTestId("report-build").click();
        await choose("source", sales);
        await choose("join", new RegExp("^" + teams + " "));
        await page.getByTestId("builder-add-rule").click();
        await choose("filter-field", teams + ".region");
        await page.getByTestId("builder-value").fill("north");
        await choose("groups", "sold_at");
        await choose("bucket", "month");
        await page.getByTestId("builder-add-measure").click();
        await choose("aggregate", "SUM");
        await choose("measure", "order");
        await choose("sort", "sum_order");
        await page.getByTestId("builder-direction").click();
        await page.getByTestId("builder-limit").fill("25");
        const preview = page.getByTestId("builder-sql");
        await expect(preview).toContainText(
          `LEFT JOIN "${teams}" AS t1 ON t0."team_id" = t1."id"`,
        );
        await expect(preview).toContainText('SUM(t0."order")');
        await expect(preview).toContainText('WHERE t1."region" = {{filter_1}}');
        await expect(preview).not.toContainText("north");
        await expect(preview).toContainText("ORDER BY 2 DESC");
        await expect(preview).toContainText("LIMIT 25");
        await page.getByTestId("builder-apply").click();
        await expect(editor.getByTestId("param-filter_1")).toHaveValue("north");
        await editor.getByTestId("report-view-table").click();
        await expect(editor.getByTestId("ai-result-grid")).toContainText(
          "2025-03-01",
        );
        await expect(editor.getByTestId("ai-result-grid")).toContainText("23");
      });
      await test.step("Save SQL with a bound default and run it again from the sidebar", async () => {
        const title = `By month ${suffix}`;
        await editor.getByTestId("ai-report-title").fill(title);
        await editor.getByTestId("ai-report-save-canvas").click();
        await boards.open();
        await expect(boards.item(title)).toBeVisible();
        await page.reload();
        await tree.waitForTreeLoad();
        await boards.openItem(title);
        await expect(editor.getByTestId("param-filter_1")).toHaveValue("north");
        await expect(editor.getByTestId("ai-report-sql")).toContainText(
          "GROUP BY",
        );
      });
      await test.step("Choose a view, reject a nonnumeric limit and run a projection", async () => {
        await editor.getByTestId("report-build").click();
        await choose("source", view);
        await choose("fields", "order");
        await page.getByTestId("builder-limit").fill("0");
        await expect(page.getByTestId("builder-apply")).toBeDisabled();
        await page.getByTestId("builder-limit").fill("2");
        await page.getByTestId("builder-apply").click();
        await editor.getByTestId("report-view-table").click();
        await expect(
          editor.getByTestId("ai-result-grid").getByRole("row"),
        ).toHaveCount(3);
      });
    });
  } finally {
    removeSqliteDbFile(dbPath);
  }
});
