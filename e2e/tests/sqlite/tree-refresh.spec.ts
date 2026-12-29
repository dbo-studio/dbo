import { execFileSync } from "node:child_process";
import { expect, test, type Page, type Route } from "@playwright/test";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import { connectionIdByName } from "../../helpers/backupApi";
import {
  removeSqliteDbFile,
  setupSqliteConnection,
} from "../../helpers/objectFormSqliteLifecycle";
import { withConnectionCleanup } from "../../helpers/safeCleanup";
import { ObjectTreePage } from "../../pages";

const isTreeLevel = (url: URL): boolean => url.pathname === "/api/tree";
const isFolder = (route: Route): boolean =>
  Boolean(new URL(route.request().url()).searchParams.get("parentId"));

type Case = {
  page: Page;
  tree: ObjectTreePage;
  connectionName: string;
  sql: (statement: string) => void;
};

/** Runs `body` on a connected SQLite file with 60 tables; `sql` changes the file behind the app's back. */
async function withTables(
  page: Page,
  name: string,
  body: (c: Case) => Promise<void>,
): Promise<void> {
  const connectionName = `e2e-${name}`;
  const dbPath = `/tmp/dbo-e2e-${name}.db`;
  const sql = (statement: string): void =>
    void execFileSync("sqlite3", [dbPath, statement]);
  removeSqliteDbFile(dbPath);
  sql(
    Array.from(
      { length: 60 },
      (_, i) => `create table item_${String(i).padStart(2, "0")}(id integer);`,
    ).join(""),
  );

  await withConnectionCleanup(page, connectionName, async () => {
    try {
      await setupSqliteConnection(page, connectionName, dbPath);
      await body({ page, tree: new ObjectTreePage(page), connectionName, sql });
    } finally {
      await page.unrouteAll({ behavior: "ignoreErrors" });
      removeSqliteDbFile(dbPath);
    }
  });
}

test.describe("Object tree refresh", () => {
  test("a refresh keeps open folders, scroll position and rows on screen", async ({
    page,
  }, testInfo) => {
    await withTables(
      page,
      `tree-keep-${uniqueTestSuffix(testInfo)}`,
      async ({ tree, connectionName, sql }) => {
        const scroller = page.getByRole("tree");
        await tree.expandPath([connectionName, "Tables"]);
        await scroller.evaluate((element) => element.scrollTo({ top: 600 }));
        await expect(tree.getTreeNode("item_30")).toBeVisible();

        let release: () => void = () => undefined;
        const held = new Promise<void>((resolve) => (release = resolve));
        await page.route(isTreeLevel, async (route) => {
          await held;
          await route.continue();
        });
        sql("create table item_30a(id integer);");
        const requested = page.waitForRequest((request) =>
          isTreeLevel(new URL(request.url())),
        );
        await page
          .getByRole("button", { name: "refresh", exact: true })
          .click();
        await requested;

        await test.step("while it loads, the tree stays as it was", async () => {
          await expect(tree.getTreeNode("item_30")).toBeVisible();
          await expect(page.locator(".MuiLinearProgress-root")).toHaveCount(0);
        });

        release();
        await test.step("then the new table is there and nothing moved", async () => {
          await expect(tree.getTreeNode("item_30a")).toBeVisible();
          expect(await scroller.evaluate((element) => element.scrollTop)).toBe(
            600,
          );
        });
      },
    );
  });

  test("an answer from before a refresh is dropped", async ({
    page,
  }, testInfo) => {
    await withTables(
      page,
      `tree-stale-${uniqueTestSuffix(testInfo)}`,
      async ({ tree, connectionName, sql }) => {
        await tree.expandNode(connectionName);

        let release: () => void = () => undefined;
        const held = new Promise<void>((resolve) => (release = resolve));
        let first = true;
        await page.route(isTreeLevel, async (route) => {
          if (!first || !isFolder(route)) return route.continue();
          first = false;
          const old = await route.fetch();
          await held;
          await route.fulfill({ response: old });
        });

        const oldAnswer = page.waitForResponse(
          (response) =>
            isTreeLevel(new URL(response.url())) &&
            response.url().includes("parentId="),
        );
        await tree.getTreeNode("Tables").click();
        await expect.poll(() => first).toBe(false);
        sql("create table aaa_new(id integer);");
        await page
          .getByRole("button", { name: "refresh", exact: true })
          .click();
        await expect(tree.getTreeNode("aaa_new")).toBeVisible();

        release();
        await oldAnswer;
        await expect(tree.getTreeNode("item_00")).toBeVisible();
        await expect(tree.getTreeNode("aaa_new")).toBeVisible();
      },
    );
  });

  test("a folder that fails to refresh keeps what it showed", async ({
    page,
  }, testInfo) => {
    await withTables(
      page,
      `tree-fail-${uniqueTestSuffix(testInfo)}`,
      async ({ tree, connectionName }) => {
        await tree.expandPath([connectionName, "Tables"]);
        await expect(tree.getTreeNode("item_00")).toBeVisible();
        await page.route(isTreeLevel, (route) =>
          isFolder(route)
            ? route.fulfill({ status: 500, json: { message: "boom" } })
            : route.continue(),
        );

        const failed = page.waitForResponse(
          (response) => response.status() === 500,
        );
        await tree.getTreeNode("Tables").press("F5");
        await failed;
        await expect(tree.getTreeNode("item_00")).toBeVisible();
        await expect(tree.getTreeNode("Tables")).toHaveAttribute(
          "aria-expanded",
          "true",
        );
      },
    );
  });

  test("changes made outside the app are found by asking the server or indexing again", async ({
    page,
  }, testInfo) => {
    await withTables(
      page,
      `tree-index-${uniqueTestSuffix(testInfo)}`,
      async ({ tree, connectionName, sql }) => {
        const connectionId = await connectionIdByName(page, connectionName);
        const indexed = async (): Promise<boolean> => {
          const answer = await page.request.get("/api/tree/search", {
            params: { connectionId, query: "item_00" },
          });
          return ((await answer.json()) as { data: { indexed: boolean } }).data
            .indexed;
        };
        await expect.poll(indexed).toBe(true);

        await test.step("the index does not know the new table, the server does", async () => {
          sql("create table outside_one(id integer);");
          await tree.treeSearchInput().fill("outside_one");
          await expect(page.getByText("No matches")).toBeVisible();
          await page.getByTestId("tree-search-server").click();
          await expect(tree.getTreeNode("outside_one")).toBeVisible();
          await expect(page.getByTestId("tree-search-server")).toHaveCount(0);
        });

        await test.step("indexing again finds the next one, and an open search updates by itself", async () => {
          await tree.treeSearchInput().fill("");
          sql("create table outside_two(id integer);");
          const request = page.waitForRequest(
            (r) => new URL(r.url()).pathname === "/api/tree/index",
          );
          await tree.runTreeAction(connectionName, "Index object names");
          expect((await request).postDataJSON()).toMatchObject({ optIn: true });
          await tree.treeSearchInput().fill("outside_two");
          await expect(tree.getTreeNode("outside_two")).toBeVisible();
        });
      },
    );
  });

  test("a production connection is indexed only once the user asks for it", async ({
    page,
  }, testInfo) => {
    const name = `e2e-tree-prod-${uniqueTestSuffix(testInfo)}`;
    const dbPath = `/tmp/dbo-${name}.db`;
    removeSqliteDbFile(dbPath);
    execFileSync("sqlite3", [dbPath, "create table prod_orders(id integer);"]);

    await withConnectionCleanup(page, name, async () => {
      try {
        const created = await page.request.post("/api/connections", {
          data: {
            name,
            type: "sqlite",
            env: "prod",
            options: { path: dbPath },
          },
        });
        expect(created.ok(), await created.text()).toBeTruthy();
        const connectionId = await connectionIdByName(page, name);
        const search = async (): Promise<{
          indexed: boolean;
          results: unknown[];
        }> => {
          const answer = await page.request.get("/api/tree/search", {
            params: { connectionId, query: "prod_orders" },
          });
          return (
            (await answer.json()) as {
              data: { indexed: boolean; results: unknown[] };
            }
          ).data;
        };

        await test.step("connecting and refreshing leave it alone; search still reads the server", async () => {
          await page.request.get("/api/tree", { params: { connectionId } });
          await page.request.post("/api/tree/index", {
            data: { connectionId },
          });
          for (let i = 0; i < 5; i++)
            expect(await search()).toMatchObject({
              indexed: false,
              results: [{}],
            });
        });

        await test.step("asking for the index builds it", async () => {
          const asked = await page.request.post("/api/tree/index", {
            data: { connectionId, optIn: true },
          });
          expect(asked.ok()).toBeTruthy();
          await expect
            .poll(search)
            .toMatchObject({ indexed: true, results: [{}] });
        });
      } finally {
        removeSqliteDbFile(dbPath);
      }
    });
  });
});
