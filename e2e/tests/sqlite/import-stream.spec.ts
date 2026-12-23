import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import { connectionIdByName, waitForJob } from "../../helpers/backupApi";
import {
  cleanupImportExportSqlite,
  dropTables,
  setupImportExport,
} from "../../helpers/importExport";
import { withConnectionCleanup } from "../../helpers/safeCleanup";

test.describe("Streaming import SQLite", () => {
  test("1M-row CSV import completes and preview reports the estimate", async ({
    page,
  }, testInfo) => {
    test.setTimeout(300_000);
    const suffix = uniqueTestSuffix(testInfo);
    const connectionName = `imp-stream-${suffix}`;
    const table = `e2e_stream_${suffix}`;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dbo-e2e-stream-"));
    const csvPath = path.join(tmp, `${table}.csv`);

    await withConnectionCleanup(page, connectionName, async () => {
      const pages = await setupImportExport(page, { connectionName }, "sqlite");
      try {
        await pages.sqlEditor.typeAndRun(
          `DROP TABLE IF EXISTS ${table};\nCREATE TABLE ${table} (id INT PRIMARY KEY, name VARCHAR(50) NOT NULL);`,
        );
        const out = fs.createWriteStream(csvPath);
        out.write("id,name\n");
        for (let i = 1; i <= 1_000_000; i++) {
          out.write(`${i},row-${i}\n`);
        }
        await new Promise<void>((resolve, reject) => {
          out.end(() => resolve());
          out.on("error", reject);
        });

        const preview = await page.request.post("/api/import/preview", {
          multipart: {
            format: "csv",
            data: {
              name: `${table}.csv`,
              mimeType: "text/csv",
              buffer: fs.readFileSync(csvPath),
            },
          },
        });
        expect(preview.ok(), await preview.text()).toBeTruthy();
        const estimate = (
          (await preview.json()) as {
            data: { totalRows: number; fileSize: number };
          }
        ).data;
        expect(estimate.totalRows).toBe(1_000_000);
        expect(estimate.fileSize).toBeGreaterThan(0);

        const connectionId = await connectionIdByName(page, connectionName);
        const started = await page.request.post("/api/import", {
          multipart: {
            connectionId: String(connectionId),
            table,
            format: "csv",
            continueOnError: "false",
            skipErrors: "false",
            maxErrors: "0",
            chunkSize: "1000",
            data: {
              name: `${table}.csv`,
              mimeType: "text/csv",
              buffer: fs.readFileSync(csvPath),
            },
          },
        });
        expect(started.ok(), await started.text()).toBeTruthy();
        const jobId = ((await started.json()) as { data: { jobId: number } })
          .data.jobId;
        const job = await waitForJob(page, jobId, 240_000);
        expect(job.status, job.error).toBe("completed");

        const count = await page.request.post("/api/query/raw", {
          data: {
            connectionId,
            query: `SELECT COUNT(*) AS n FROM "${table}"`,
          },
        });
        const body = (await count.json()) as {
          data: { data: Array<Record<string, unknown>> };
        };
        expect(Number(body.data.data[0]?.n ?? 0)).toBe(1_000_000);

        const exported = await page.request.post("/api/export", {
          data: {
            connectionId,
            table,
            query: `SELECT * FROM "${table}"`,
            format: "csv",
          },
        });
        expect(exported.ok(), await exported.text()).toBeTruthy();
        const exportJobId = (
          (await exported.json()) as { data: { jobId: number } }
        ).data.jobId;
        const exportJob = await waitForJob(page, exportJobId, 240_000);
        expect(exportJob.status, exportJob.error).toBe("completed");
        const csv = await page.request.get(`/api/jobs/${exportJobId}/result`);
        expect(csv.ok()).toBeTruthy();
        const lines = (await csv.body())
          .toString("utf8")
          .split(/\r?\n/)
          .filter((line) => line.length > 0);
        expect(lines).toHaveLength(1_000_001);
      } finally {
        await dropTables(pages.sqlEditor, [table]);
        cleanupImportExportSqlite(pages);
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    });
  });
});
