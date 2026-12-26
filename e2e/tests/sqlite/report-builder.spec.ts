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
    });
  } finally {
    removeSqliteDbFile(dbPath);
  }
});
