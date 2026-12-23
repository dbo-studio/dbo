import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import {
  connectionIdByName,
  startJob,
  waitForJob,
} from "../../helpers/backupApi";
import {
  cleanupImportExportSqlite,
  dropTables,
  setupImportExport,
} from "../../helpers/importExport";
import { apiRoute, waitForResponseDuring } from "../../helpers/network";
import { withConnectionCleanup } from "../../helpers/safeCleanup";
import { ObjectTreePage } from "../../pages";

test.describe("Database import wizard SQLite", () => {
  test("zip import maps tables, skips a file, and shows the review estimate", async ({
    page,
  }, testInfo) => {
    const suffix = uniqueTestSuffix(testInfo);
    const connectionName = `db-wiz-${suffix}`;
    const parent = `e2e_wiz_parent_${suffix}`;
    const child = `e2e_wiz_child_${suffix}`;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dbo-e2e-wiz-"));
    const zipPath = path.join(tmp, `dump-${suffix}.zip`);

    await withConnectionCleanup(page, connectionName, async () => {
      const pages = await setupImportExport(page, { connectionName }, "sqlite");
      const tree = new ObjectTreePage(page);
      try {
        await pages.sqlEditor.typeAndRun(
          [
            `DROP TABLE IF EXISTS ${child};`,
            `DROP TABLE IF EXISTS ${parent};`,
            `CREATE TABLE ${parent} (id INT PRIMARY KEY, name VARCHAR(50) NOT NULL);`,
            `CREATE TABLE ${child} (id INT PRIMARY KEY, parent_id INT NOT NULL, FOREIGN KEY (parent_id) REFERENCES ${parent}(id));`,
            `INSERT INTO ${parent} (id, name) VALUES (1, 'one'), (2, 'two');`,
            `INSERT INTO ${child} (id, parent_id) VALUES (10, 1), (11, 2);`,
          ].join("\n"),
        );
        const connectionId = await connectionIdByName(page, connectionName);
        const jobId = await startJob(page, "/api/export", {
          connectionId,
          scope: "tables",
          tables: [parent, child],
          format: "csv",
        });
        const job = await waitForJob(page, jobId);
        expect(job.status, job.error).toBe("completed");
        const zip = await page.request.get(`/api/jobs/${jobId}/result`);
        expect(zip.ok()).toBeTruthy();
        fs.writeFileSync(zipPath, await zip.body());
        await pages.sqlEditor.typeAndRun(
          [`DELETE FROM ${child};`, `DELETE FROM ${parent};`].join("\n"),
        );

        await test.step("Open database import from the SQLite connection", async () => {
          await tree.runTreeAction(connectionName, "Import");
          await expect(page.getByText("Import Data")).toBeVisible({
            timeout: 10000,
          });
        });

        const modal = page
          .locator(".MuiModal-root")
          .filter({ hasText: "Import Data" });

        await test.step("Map matching files and skip the child table", async () => {
          await page.locator('input[type="file"]').setInputFiles(zipPath);
          await modal
            .getByRole("button", { name: "Next", exact: true })
            .click();
          await expect(modal.getByTestId("import-table-mapping")).toBeVisible({
            timeout: 15000,
          });
          await expect(
            modal
              .getByText(`${parent}.csv`, { exact: true })
              .locator("..")
              .getByRole("checkbox", { name: "Create table" }),
          ).not.toBeChecked();
          await modal
            .getByText(`${child}.csv`, { exact: true })
            .locator("..")
            .getByRole("checkbox", { name: "Skip" })
            .check();
          await modal
            .getByRole("button", { name: "Next", exact: true })
            .click();
          await expect(modal.getByTestId("import-estimate")).toBeVisible();
          await expect(modal.getByTestId("import-estimate")).toContainText(
            "rows",
          );
        });

        await test.step("Import writes only the mapped parent rows", async () => {
          await waitForResponseDuring(page, apiRoute.importStart, () =>
            modal.getByRole("button", { name: "Import", exact: true }).click(),
          );
          await expect(page.getByText("Importing Data")).toBeVisible({
            timeout: 10000,
          });
          await expect(page.getByText(/import completed/i)).toBeVisible({
            timeout: 60000,
          });
          await page.getByRole("button", { name: "Close" }).click();

          const parentCount = await page.request.post("/api/query/raw", {
            data: {
              connectionId,
              query: `SELECT COUNT(*) AS n FROM "${parent}"`,
            },
          });
          const childCount = await page.request.post("/api/query/raw", {
            data: {
              connectionId,
              query: `SELECT COUNT(*) AS n FROM "${child}"`,
            },
          });
          const parentBody = (await parentCount.json()) as {
            data: { data: Array<Record<string, unknown>> };
          };
          const childBody = (await childCount.json()) as {
            data: { data: Array<Record<string, unknown>> };
          };
          expect(Number(parentBody.data.data[0]?.n ?? 0)).toBe(2);
          expect(Number(childBody.data.data[0]?.n ?? 0)).toBe(0);
        });
      } finally {
        if (await page.getByRole("dialog").isVisible().catch(() => false)) {
          await page.keyboard.press("Escape");
        }
        await dropTables(pages.sqlEditor, [child, parent]);
        cleanupImportExportSqlite(pages);
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    });
  });
});
