import { expect, test, type Page } from "@playwright/test";
import { type DbEngine, getDbConfig } from "../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../fixtures/uniqueSuffix";
import { ConnectionPage, ObjectTreePage } from "../pages";
import { connectionIdByName, rawQuery } from "./backupApi";
import { engineLabel } from "./importExport";
import {
  ensureSqliteDbFile,
  removeSqliteDbFile,
} from "./objectFormSqliteLifecycle";
import { withConnectionCleanup } from "./safeCleanup";

type SearchAnswer = {
  results: { node: { name: string }; path: { id: string }[] }[];
  indexed: boolean;
};

async function search(
  page: Page,
  connectionId: number,
  query: string,
): Promise<SearchAnswer> {
  const response = await page.request.get("/api/tree/search", {
    params: { connectionId, query, kind: "table" },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return ((await response.json()) as { data: SearchAnswer }).data;
}

/** The index is brought up to date in the background, shortly after the change. */
async function expectIndexed(
  page: Page,
  connectionId: number,
  query: string,
  names: string[],
): Promise<void> {
  await expect
    .poll(
      async () => {
        const { indexed, results } = await search(page, connectionId, query);
        return { indexed, names: results.map((hit) => hit.node.name) };
      },
      { timeout: 30_000 },
    )
    .toEqual({ indexed: true, names });
}

export function defineTreeSearchTests(engine: DbEngine): void {
  test.describe(`Tree search index ${engineLabel(engine)}`, () => {
    test("names are indexed after connecting and follow schema changes", async ({
      page,
    }, testInfo) => {
      const suffix = uniqueTestSuffix(testInfo);
      const connectionName = `ts-${suffix}`;
      const table = `e2e_orders_created_${suffix}`;
      const sqlitePath = `/tmp/dbo-e2e-ts-${suffix}.db`;
      if (engine === "sqlite") ensureSqliteDbFile(sqlitePath);

      await withConnectionCleanup(page, connectionName, async () => {
        const connectionPage = new ConnectionPage(page);
        await connectionPage.goto();
        await connectionPage.waitForReady();
        await connectionPage.setupConnection(
          getDbConfig(engine, connectionName, sqlitePath),
        );
        const connectionId = await connectionIdByName(page, connectionName);
        const tree = new ObjectTreePage(page);

        try {
          await test.step("a table created with SQL is found without a refresh", async () => {
            const storage = engine === "clickhouse" ? " ENGINE = Memory" : "";
            await rawQuery(
              page,
              connectionId,
              `CREATE TABLE ${table} (id INT)${storage}`,
            );
            await expectIndexed(page, connectionId, table, [table]);
          });

          await test.step("the tree shows it although its folder was never opened", async () => {
            await tree.treeSearchInput().fill(table);
            await expect(page.getByTestId("tree-search-status")).toHaveText(
              "1 result",
            );
            await expect(tree.getTreeNode(table)).toBeVisible();
          });

          await test.step("the start of each word is enough", async () => {
            await tree.treeSearchInput().fill(`ord_cre_${suffix}`);
            await expect(page.getByTestId("tree-search-status")).toHaveText(
              "1 result",
            );
            await expect(tree.getTreeNode(table)).toBeVisible();
          });

          await test.step("it is still found after its folders were read again", async () => {
            const { path } = (await search(page, connectionId, table))
              .results[0];
            for (const folder of path.slice(1)) {
              const level = await page.request.get("/api/tree", {
                params: { connectionId, parentId: folder.id, fromCache: false },
              });
              expect(level.ok(), await level.text()).toBeTruthy();
            }
            // Other requests in between must not disturb what the index kept of those.
            for (let i = 0; i < 20; i++)
              await search(page, connectionId, `unrelated_${i}`);
            await expectIndexed(page, connectionId, table, [table]);
          });

          await test.step("a dropped table is no longer found", async () => {
            await rawQuery(page, connectionId, `DROP TABLE ${table}`);
            await expectIndexed(page, connectionId, table, []);
          });
        } finally {
          await page.request.post("/api/query/raw", {
            data: { connectionId, query: `DROP TABLE IF EXISTS ${table}` },
          });
        }
      });

      if (engine === "sqlite") removeSqliteDbFile(sqlitePath);
    });
  });
}
