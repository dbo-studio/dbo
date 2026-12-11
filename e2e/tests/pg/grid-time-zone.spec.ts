import { expect, test } from "@playwright/test";
import { getDbConfig } from "../../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import { withConnectionCleanup } from "../../helpers/safeCleanup";
import {
  ConnectionPage,
  DataBrowserPage,
  DataGridPage,
  SettingsPage,
  SqlEditorPage,
} from "../../pages";

const UTC_TEXT = "2024-06-01 12:00:00+00:00";
const TEHRAN_TEXT = "2024-06-01 15:30:00+03:30";

test.describe("Grid time zone", () => {
  test("Zoned timestamps follow the Settings time zone and editing keeps the stored value", async ({
    page,
  }, testInfo) => {
    const suffix = uniqueTestSuffix(testInfo);
    const connectionName = `grid-tz-${suffix}`;
    const tableName = `e2e_grid_tz_${suffix}`;

    await withConnectionCleanup(page, connectionName, async () => {
      const connectionPage = new ConnectionPage(page);
      const sqlEditor = new SqlEditorPage(page);
      const dataBrowser = new DataBrowserPage(page);
      const dataGrid = new DataGridPage(page);
      const settings = new SettingsPage(page);
      const config = getDbConfig("postgresql", connectionName);

      await connectionPage.goto();
      await connectionPage.waitForReady();
      await connectionPage.setupConnection(config);
      await sqlEditor.open();
      await sqlEditor.selectContext("default", "public");
      await sqlEditor.typeAndRun(
        `
DROP TABLE IF EXISTS ${tableName};
CREATE TABLE ${tableName} (
  id INT PRIMARY KEY,
  seen_at TIMESTAMPTZ NOT NULL,
  noted_at TIMESTAMP WITHOUT TIME ZONE NOT NULL
);
INSERT INTO ${tableName} (id, seen_at, noted_at)
VALUES (1, TIMESTAMPTZ '2024-06-01 12:00:00+00', TIMESTAMP '2024-06-01 12:00:00');
        `.trim(),
      );

      try {
        await test.step("Open the table", async () => {
          await dataBrowser.openTableFromTree(
            [connectionName, "default", "public"],
            tableName,
          );
          await dataGrid.waitForData("2024-06-01");
        });

        await test.step("Show the instant in UTC and Tehran", async () => {
          await settings.open();
          await settings.selectDisplayTimeZone("UTC");
          await settings.close();
          await expect(dataGrid.grid.getByText(UTC_TEXT, { exact: true }).first()).toBeVisible();
          await expect(
            dataGrid.grid.getByText(TEHRAN_TEXT, { exact: true }),
          ).toHaveCount(0);

          await settings.open();
          await settings.selectDisplayTimeZone("Asia/Tehran");
          await settings.close();
          await expect(dataGrid.grid.getByText(TEHRAN_TEXT, { exact: true }).first()).toBeVisible();
        });

        await test.step("Editor still shows the stored value", async () => {
          await settings.open();
          await settings.selectDisplayTimeZone("UTC");
          await settings.close();
          const cell = dataGrid.grid.getByText(UTC_TEXT, { exact: true }).first();
          await cell.click({ clickCount: 2, delay: 40 });
          const input = dataGrid.grid.getByTestId("grid-cell-datetime");
          await expect(input).toBeVisible();
          await expect(input).not.toHaveValue(UTC_TEXT);
          await page.keyboard.press("Escape");
        });

        await test.step("As stored restores the database text", async () => {
          await settings.open();
          await settings.selectDisplayTimeZone("As stored");
          await settings.close();
          await expect(dataGrid.grid.getByText(UTC_TEXT, { exact: true })).toHaveCount(
            0,
          );
          await expect(
            dataGrid.grid.getByText(TEHRAN_TEXT, { exact: true }),
          ).toHaveCount(0);
        });
      } finally {
        await sqlEditor.open();
        await sqlEditor.typeAndRun(`DROP TABLE IF EXISTS ${tableName};`);
      }
    });
  });
});
