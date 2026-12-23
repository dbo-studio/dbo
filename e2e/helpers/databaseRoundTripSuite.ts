import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import type { DbEngine } from "../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../fixtures/uniqueSuffix";
import {
  connectionIdByName,
  scopeFor,
  startJob,
  waitForJob,
} from "./backupApi";
import { createTableSql } from "./ddl";
import {
  cleanupImportExportSqlite,
  dropTables,
  engineLabel,
  setupImportExport,
} from "./importExport";
import { withConnectionCleanup } from "./safeCleanup";

async function exportBytes(
  page: import("@playwright/test").Page,
  data: Record<string, unknown>,
): Promise<Buffer> {
  const jobId = await startJob(page, "/api/export", data);
  const job = await waitForJob(page, jobId);
  expect(job.status, job.error).toBe("completed");
  const response = await page.request.get(`/api/jobs/${jobId}/result`);
  expect(response.ok()).toBeTruthy();
  return response.body();
}

async function importFile(
  page: import("@playwright/test").Page,
  fields: Record<string, string>,
  filePath: string,
  fileName: string,
  mimeType: string,
  expectStatus: "completed" | "failed" = "completed",
): Promise<number> {
  const response = await page.request.post("/api/import", {
    multipart: {
      ...fields,
      data: {
        name: fileName,
        mimeType,
        buffer: fs.readFileSync(filePath),
      },
    },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  const jobId = ((await response.json()) as { data: { jobId: number } }).data
    .jobId;
  const job = await waitForJob(page, jobId, 180_000);
  expect(job.status, job.error).toBe(expectStatus);
  return jobId;
}

async function countRows(
  page: import("@playwright/test").Page,
  connectionId: number,
  table: string,
  engine: DbEngine,
): Promise<number> {
  const quoted =
    engine === "mysql" ? `\`${table}\`` : `"${table.replaceAll('"', '""')}"`;
  const response = await page.request.post("/api/query/raw", {
    data: {
      connectionId,
      query: `SELECT COUNT(*) AS n FROM ${quoted}`,
      ...scopeFor(engine),
    },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  const body = (await response.json()) as {
    data: { data: Array<Record<string, unknown>> };
  };
  return Number(body.data.data[0]?.n ?? body.data.data[0]?.N ?? 0);
}

export function defineDatabaseRoundTripTests(engine: DbEngine): void {
  test.describe(`Database round trip ${engineLabel(engine)}`, () => {
    test("export database, import into empty database, counts match", async ({
      page,
    }, testInfo) => {
      const suffix = uniqueTestSuffix(testInfo);
      const connectionName = `db-rt-${suffix}`;
      const parent = `e2e_rt_parent_${suffix}`;
      const child = `e2e_rt_child_${suffix}`;
      const scope = scopeFor(engine);
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dbo-e2e-rt-"));
      const sqlPath = path.join(tmp, `dump-${suffix}.sql`);
      const zipPath = path.join(tmp, `dump-${suffix}.zip`);

      await withConnectionCleanup(page, connectionName, async () => {
        const pages = await setupImportExport(page, { connectionName }, engine);
        try {
          await pages.sqlEditor.typeAndRun(
            [
              `DROP TABLE IF EXISTS ${child};`,
              `DROP TABLE IF EXISTS ${parent};`,
              ...(engine === "clickhouse"
                ? [
                    `${createTableSql(engine, parent, ["id Int32", "name String"], "id")};`,
                    `${createTableSql(engine, child, ["id Int32", "parent_id Int32"], "id")};`,
                  ]
                : [
                    `CREATE TABLE ${parent} (id INT PRIMARY KEY, name VARCHAR(50) NOT NULL);`,
                    `CREATE TABLE ${child} (id INT PRIMARY KEY, parent_id INT NOT NULL, FOREIGN KEY (parent_id) REFERENCES ${parent}(id));`,
                  ]),
              `INSERT INTO ${parent} (id, name) VALUES (1, 'one'), (2, 'two');`,
              `INSERT INTO ${child} (id, parent_id) VALUES (10, 1), (11, 2);`,
            ].join("\n"),
          );
          const connectionId = await connectionIdByName(page, connectionName);

          await test.step("Estimate reports table and row counts", async () => {
            const response = await page.request.post("/api/export/estimate", {
              data: {
                connectionId,
                scope: "tables",
                tables: [parent, child],
                format: "sql",
                content: "both",
                ...scope,
              },
            });
            expect(response.ok(), await response.text()).toBeTruthy();
            const estimate = (
              (await response.json()) as {
                data: { tables: number; rows: number; estimatedBytes: number };
              }
            ).data;
            expect(estimate.tables).toBe(2);
            expect(estimate.rows).toBe(4);
            expect(estimate.estimatedBytes).toBeGreaterThan(0);
          });

          await test.step("SQL dump re-imports into an empty database", async () => {
            const sql = await exportBytes(page, {
              connectionId,
              scope: "tables",
              tables: [child, parent],
              content: "both",
              format: "sql",
              ...scope,
            });
            fs.writeFileSync(sqlPath, sql);
            await dropTables(pages.sqlEditor, [child, parent]);
            await importFile(
              page,
              {
                connectionId: String(connectionId),
                format: "sql",
                scope: "database",
                continueOnError: "false",
                skipErrors: "false",
                maxErrors: "0",
                ...(scope.database ? { database: scope.database } : {}),
                ...(scope.schema ? { schema: scope.schema } : {}),
              },
              sqlPath,
              `dump-${suffix}.sql`,
              "application/sql",
            );
            expect(await countRows(page, connectionId, parent, engine)).toBe(2);
            expect(await countRows(page, connectionId, child, engine)).toBe(2);
          });

          await test.step("CSV zip imports into matching tables", async () => {
            const zip = await exportBytes(page, {
              connectionId,
              scope: "tables",
              tables: [parent, child],
              format: "csv",
              ...scope,
            });
            fs.writeFileSync(zipPath, zip);
            await pages.sqlEditor.typeAndRun(
              [`DELETE FROM ${child};`, `DELETE FROM ${parent};`].join("\n"),
            );
            const preview = await page.request.post("/api/import/preview", {
              multipart: {
                format: "zip",
                scope: "database",
                data: {
                  name: `dump-${suffix}.zip`,
                  mimeType: "application/zip",
                  buffer: zip,
                },
              },
            });
            expect(preview.ok(), await preview.text()).toBeTruthy();
            const files = (
              (await preview.json()) as {
                data: { files: Array<{ name: string; table: string }> };
              }
            ).data.files;
            expect(files.map((file) => file.table).sort()).toEqual(
              [child, parent].sort(),
            );

            await importFile(
              page,
              {
                connectionId: String(connectionId),
                format: "zip",
                scope: "database",
                continueOnError: "false",
                skipErrors: "false",
                maxErrors: "0",
                tables: JSON.stringify([
                  { file: `${parent}.csv`, table: parent },
                  { file: `${child}.csv`, table: child },
                ]),
                ...(scope.database ? { database: scope.database } : {}),
                ...(scope.schema ? { schema: scope.schema } : {}),
              },
              zipPath,
              `dump-${suffix}.zip`,
              "application/zip",
            );
            expect(await countRows(page, connectionId, parent, engine)).toBe(2);
            expect(await countRows(page, connectionId, child, engine)).toBe(2);
          });

          await test.step("Unmatched zip files can be skipped or mapped", async () => {
            await pages.sqlEditor.typeAndRun(
              [`DELETE FROM ${child};`, `DELETE FROM ${parent};`].join("\n"),
            );
            await importFile(
              page,
              {
                connectionId: String(connectionId),
                format: "zip",
                scope: "database",
                continueOnError: "false",
                skipErrors: "false",
                maxErrors: "0",
                tables: JSON.stringify([
                  { file: `${parent}.csv`, table: parent },
                  { file: `${child}.csv`, table: child, skip: true },
                ]),
                ...(scope.database ? { database: scope.database } : {}),
                ...(scope.schema ? { schema: scope.schema } : {}),
              },
              zipPath,
              `dump-${suffix}.zip`,
              "application/zip",
            );
            expect(await countRows(page, connectionId, parent, engine)).toBe(2);
            expect(await countRows(page, connectionId, child, engine)).toBe(0);

            const mappedParent = `e2e_rt_mapped_${suffix}`;
            await pages.sqlEditor.typeAndRun(
              engine === "clickhouse"
                ? `${createTableSql(engine, mappedParent, ["id Int32", "name String"], "id")};`
                : `CREATE TABLE ${mappedParent} (id INT PRIMARY KEY, name VARCHAR(50) NOT NULL);`,
            );
            await importFile(
              page,
              {
                connectionId: String(connectionId),
                format: "zip",
                scope: "database",
                continueOnError: "false",
                skipErrors: "false",
                maxErrors: "0",
                tables: JSON.stringify([
                  { file: `${parent}.csv`, table: mappedParent },
                  { file: `${child}.csv`, skip: true },
                ]),
                ...(scope.database ? { database: scope.database } : {}),
                ...(scope.schema ? { schema: scope.schema } : {}),
              },
              zipPath,
              `dump-${suffix}.zip`,
              "application/zip",
            );
            expect(
              await countRows(page, connectionId, mappedParent, engine),
            ).toBe(2);
            await dropTables(pages.sqlEditor, [mappedParent]);
          });

          await test.step("SQL dump reports statement-level errors", async () => {
            const badSql = path.join(tmp, `bad-${suffix}.sql`);
            fs.writeFileSync(
              badSql,
              [
                `INSERT INTO ${parent} (id, name) VALUES (3, 'three');`,
                `INSERT INTO missing_${suffix} (id) VALUES (1);`,
                `INSERT INTO ${parent} (id, name) VALUES (4, 'four');`,
              ].join("\n"),
            );
            const jobId = await importFile(
              page,
              {
                connectionId: String(connectionId),
                format: "sql",
                scope: "database",
                continueOnError: "true",
                skipErrors: "false",
                maxErrors: "0",
                ...(scope.database ? { database: scope.database } : {}),
                ...(scope.schema ? { schema: scope.schema } : {}),
              },
              badSql,
              `bad-${suffix}.sql`,
              "application/sql",
            );
            const detail = await page.request.get(`/api/jobs/${jobId}`);
            expect(detail.ok(), await detail.text()).toBeTruthy();
            const result = (
              (await detail.json()) as {
                data: {
                  result?: {
                    errors?: Array<{ message: string }>;
                    failedRows?: number;
                  };
                };
              }
            ).data.result;
            expect(result?.failedRows ?? 0).toBeGreaterThan(0);
            expect(
              (result?.errors ?? []).some((item) =>
                /statement \d+:/i.test(item.message),
              ),
            ).toBeTruthy();
            expect(await countRows(page, connectionId, parent, engine)).toBe(4);
          });
        } finally {
          await dropTables(pages.sqlEditor, [
            child,
            parent,
            `e2e_rt_mapped_${suffix}`,
          ]);
          cleanupImportExportSqlite(pages);
          fs.rmSync(tmp, { recursive: true, force: true });
        }
      });
    });
  });
}
