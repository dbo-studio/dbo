import { expect, test } from "@playwright/test";

import { getDbConfig } from "../../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import {
  ensureSqliteDbFile,
  removeSqliteDbFile,
} from "../../helpers/objectFormSqliteLifecycle";
import { withConnectionCleanup } from "../../helpers/safeCleanup";
import { BoardsPage, ConnectionPage, ObjectTreePage } from "../../pages";

test("click a category to filter a card and drill through to its saved rows", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(150_000);
  const suffix = uniqueTestSuffix(testInfo).replace(/[^a-z0-9_]/gi, "_");
  const connectionName = `board-clicks-${suffix}`;
  const dbPath = `/tmp/dbo-e2e-board-clicks-${suffix}.db`;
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

      const connections = (await (
        await page.request.get("/api/connections")
      ).json()) as {
        data: Array<{ id: number; name: string }>;
      };
      const connectionId = connections.data.find(
        (item) => item.name === connectionName,
      )?.id as number;
      const name = `Actions ${suffix}`;
      const board = (
        await (
          await page.request.post("/api/dashboards", {
            data: { connectionId, name },
          })
        ).json()
      ).data.id;
      const pin = async (title: string, sql: string, chart: object) => {
        const response = await page.request.post("/api/questions", {
          data: { connectionId, name: title + " " + suffix, sql, chart },
        });
        const questionId = (await response.json()).data.id;
        const result = await page.request.post(
          `/api/dashboards/${board}/cards`,
          { data: { questionId } },
        );
        expect(result.ok()).toBeTruthy();
        return (await result.json()).data.cards.at(-1).id;
      };
      const source = await pin(
        "Volume",
        "SELECT 'west' AS region, 3 AS amount UNION ALL SELECT 'east', 5",
        { type: "bar", x: "region", y: ["amount"] },
      );
      const detail = await pin(
        "Orders",
        "SELECT {{chosen}} AS selected, 'detail row' AS note",
        { type: "table", y: [] },
      );
      await pin("Locations", "SELECT 'north' AS region", {
        type: "table",
        y: [],
      });
      await page.reload();
      await tree.waitForTreeLoad();
      await boards.openItem(name);
      const cards = page.getByTestId("ai-board-card");
      const pick = async (id: string, label: string) => {
        await page.getByTestId(id).getByRole("combobox").click();
        await page.getByRole("option", { name: label, exact: true }).click();
      };
      const configure = async (index: number, action: string) => {
        await page.getByTestId("dashboard-edit").click();
        await cards.nth(index).getByTestId("board-click-editor").click();
        await pick("card-action-target", action);
        await page.getByTestId("save-card-action").click();
        await expect(page.getByTestId("save-card-action")).toHaveCount(0);
        await page.getByTestId("dashboard-edit").click();
      };
      await test.step("An invalid target cannot alter a card", async () => {
        const response = await page.request.patch(
          `/api/dashboards/${board}/cards/${source}`,
          {
            data: {
              clickAction: {
                kind: "detail",
                column: "region",
                param: "unknown",
                cardId: detail,
              },
            },
          },
        );
        expect(response.status()).toBe(400);
      });
      await test.step("A bar reruns the linked report; a table row can set the same input", async () => {
        await expect(
          cards.first().locator(".recharts-bar-rectangle"),
        ).toHaveCount(2);
        await configure(0, "Set filter · chosen");
        await cards.first().locator(".recharts-bar-rectangle").first().click();
        await expect(page.getByTestId("param-chosen")).toHaveValue("west");
        await expect(cards.nth(1).getByTestId("ai-result-grid")).toContainText(
          "west",
        );
        await configure(2, "Set filter · chosen");
        await cards
          .nth(2)
          .getByRole("row")
          .filter({ hasText: "north" })
          .click();
        await expect(cards.nth(1).getByTestId("ai-result-grid")).toContainText(
          "north",
        );
      });
      await test.step("The second bar opens filtered detail rows without changing the dashboard", async () => {
        await configure(0, "Show details · Orders " + suffix + " · chosen");
        await page.reload();
        await tree.waitForTreeLoad();
        await boards.openItem(name);
        await cards.first().locator(".recharts-bar-rectangle").nth(1).click();
        const rows = page
          .getByTestId("card-detail")
          .getByTestId("ai-result-grid");
        await expect(rows).toContainText("east");
        await expect(rows).toContainText("detail row");
        await expect(page.getByTestId("param-chosen")).toHaveValue("north");
      });
    });
  } finally {
    removeSqliteDbFile(dbPath);
  }
});
