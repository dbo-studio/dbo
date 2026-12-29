import { expect, test } from "@playwright/test";

import { createTableSql } from "./ddl";
import { type DbEngine, getDbConfig } from "../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../fixtures/uniqueSuffix";
import {
  ensureSqliteDbFile,
  removeSqliteDbFile,
} from "../helpers/objectFormSqliteLifecycle";
import { withConnectionCleanup } from "../helpers/safeCleanup";
import { BoardsPage, ConnectionPage, ObjectTreePage } from "../pages";

/** Keep the primary report on SQLite and resolve the field list on the second driver. */
export function defineDashboardSourceTests(engine: DbEngine): void {
  test(
    "combine SQLite with " + engine + " reports on a global board",
    async ({ page }, testInfo) => {
      test.setTimeout(150_000);
      const suffix = uniqueTestSuffix(testInfo).replace(/[^a-z0-9_]/gi, "_");
      const connectionName = `sources-${suffix}`;
      const dbPath = `/tmp/dbo-e2e-sources-${suffix}.db`;
      ensureSqliteDbFile(dbPath);

      try {
        await withConnectionCleanup(page, connectionName, async () => {
          const connectionPage = new ConnectionPage(page);
          const tree = new ObjectTreePage(page);

          await connectionPage.goto();
          await connectionPage.waitForReady();
          await connectionPage.setupConnection(
            getDbConfig("sqlite", connectionName, dbPath),
          );
          await tree.waitForTreeLoad();

          const connections = (await (
            await page.request.get("/api/connections")
          ).json()) as {
            data: Array<{ id: number; name: string }>;
          };
          const connectionId = connections.data.find(
            (item) => item.name === connectionName,
          )?.id as number;
          const settings = { type: "number", y: ["v"] };
          const reportName = `Totals ${suffix}`;
          const question = (
            await (
              await page.request.post("/api/questions", {
                data: {
                  connectionId,
                  name: reportName,
                  sql: "SELECT 'a,b' AS label, {{scale:number}} AS v",
                  params: { scale: "7" },
                  chart: settings,
                },
              })
            ).json()
          ).data.id;
          const boardName = `Files ${suffix}`;
          const board = (
            await (
              await page.request.post("/api/dashboards", {
                data: { connectionId: 0, name: boardName },
              })
            ).json()
          ).data.id;

          const other = connectionName + "-second";
          const otherFile = dbPath + ".second.db";
          if (engine === "sqlite") ensureSqliteDbFile(otherFile);
          try {
            await withConnectionCleanup(page, other, async () => {
              await connectionPage.goto();
              await connectionPage.waitForReady();
              await connectionPage.setupConnection(
                getDbConfig(engine, other, otherFile),
              );
              await tree.waitForTreeLoad();
              const second = (
                await (await page.request.get("/api/connections")).json()
              ).data.find((c: { name: string }) => c.name === other).id;
              expect(second).not.toEqual(connectionId);
              const table = "e2e_metrics_" + suffix;
              const raw = (query: string) =>
                page.request.post("/api/query/raw", {
                  data: {
                    connectionId: second,
                    query,
                    backgroundAfterSeconds: 0,
                  },
                });
              await expect(
                await raw(
                  createTableSql(engine, table, [
                    "region VARCHAR(20)",
                    "amount INTEGER",
                  ]),
                ),
              ).toBeOK();
              try {
                await expect(
                  await raw(
                    `INSERT INTO ${table} VALUES ('West',42),('East',17)`,
                  ),
                ).toBeOK();
                const report = (
                  await (
                    await page.request.post("/api/questions", {
                      data: {
                        connectionId: second,
                        name: "Second total",
                        sql: `SELECT sum(amount) AS v FROM ${table} WHERE {{region:field=${table}.region}}`,
                        chart: settings,
                      },
                    })
                  ).json()
                ).data.id;
                for (const questionId of [question, report])
                  await expect(
                    await page.request.post(
                      "/api/dashboards/" + board + "/cards",
                      {
                        data: { questionId },
                      },
                    ),
                  ).toBeOK();
                for (const id of [connectionId, second]) {
                  const boards = (
                    await (
                      await page.request.get("/api/dashboards", {
                        params: { connectionId: id },
                      })
                    ).json()
                  ).data;
                  expect(
                    boards
                      .find((b: { id: number }) => b.id === board)
                      .cards.map(
                        (c: { question: { connectionId: number } }) =>
                          c.question.connectionId,
                      ),
                  ).toEqual([connectionId, second]);
                }
                const sidebar = new BoardsPage(page);
                await sidebar.open();
                await sidebar.openItem(boardName);
                await expect(page.getByTestId("card-connection")).toHaveText([
                  connectionName,
                  other,
                ]);
                await expect(
                  page.getByTestId("ai-board-card-updated"),
                ).toHaveCount(2);
                await expect(page.getByTestId("filter-connection")).toHaveText(
                  other,
                );
                await page
                  .getByTestId("param-region")
                  .getByRole("combobox")
                  .click();
                await page
                  .getByRole("option", { name: "West", exact: true })
                  .click();
                await expect(
                  page
                    .getByTestId("ai-board-card")
                    .nth(1)
                    .getByTestId("ai-chart"),
                ).toContainText("42");
                await expect(
                  page
                    .getByTestId("ai-board-card")
                    .first()
                    .getByTestId("ai-chart"),
                ).toContainText("7");
              } finally {
                await expect(
                  await raw(`DROP TABLE IF EXISTS ${table}`),
                ).toBeOK();
              }
            });
          } finally {
            if (engine === "sqlite") removeSqliteDbFile(otherFile);
          }
        });
      } finally {
        removeSqliteDbFile(dbPath);
      }
    },
  );
}
