import { expect, test } from "@playwright/test";

import { getDbConfig } from "../../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import {
  ensureSqliteDbFile,
  removeSqliteDbFile,
} from "../../helpers/objectFormSqliteLifecycle";
import { withConnectionCleanup } from "../../helpers/safeCleanup";
import { BoardsPage, ConnectionPage, ObjectTreePage } from "../../pages";

test("organize dashboards and reports in nested collections", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  const suffix = uniqueTestSuffix(testInfo).replace(/[^a-z0-9_]/gi, "_");
  const connectionName = `folders-${suffix}`;
  const dbPath = `/tmp/dbo-e2e-folders-${suffix}.db`;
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
            data: { connectionId, name: boardName },
          })
        ).json()
      ).data.id;

      const put = async (
        action: string,
        id: number,
        parentId: number,
        name = "",
      ) =>
        page.request.put("/api/dashboards/collections", {
          data: { action, id, parentId, name, connectionId },
        });
      const list = async () =>
        (
          await (
            await page.request.get("/api/dashboards/collections", {
              params: { connectionId },
            })
          ).json()
        ).data;
      await expect(await put("save", 0, 0, "Team")).toBeOK();
      const root = (await list())[0].id;
      expect((await put("save", 0, root, "Sales")).ok()).toBeTruthy();
      const child = (await list()).find(
        (f: { name: string }) => f.name === "Sales",
      ).id;
      expect((await put("save", root, child, "Team")).status()).toBe(400);
      expect((await put("report", question, child)).ok()).toBeTruthy();
      expect((await put("dashboard", board, child)).ok()).toBeTruthy();
      expect((await put("delete", child, 0)).status()).toBe(400);
      await page.reload();
      await tree.waitForTreeLoad();
      await new BoardsPage(page).open();
      for (const name of [boardName, reportName])
        await expect(
          page
            .locator("details")
            .filter({ has: page.locator("summary", { hasText: "Team" }) })
            .getByText(name, { exact: true }),
        ).toBeVisible();
    });
  } finally {
    removeSqliteDbFile(dbPath);
  }
});
