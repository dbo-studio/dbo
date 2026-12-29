import { expect, test } from "@playwright/test";

import { getDbConfig } from "../../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import {
  ensureSqliteDbFile,
  removeSqliteDbFile,
} from "../../helpers/objectFormSqliteLifecycle";
import { withConnectionCleanup } from "../../helpers/safeCleanup";
import { BoardsPage, ConnectionPage, ObjectTreePage } from "../../pages";

test("resize, move, reload, share, duplicate and open a report", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(150_000);
  const suffix = uniqueTestSuffix(testInfo).replace(/[^a-z0-9_]/gi, "_");
  const connectionName = `board-layout-${suffix}`;
  const dbPath = `/tmp/dbo-e2e-board-layout-${suffix}.db`;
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
      const settings = { type: "number", y: ["v"] };
      const reportName = `Totals ${suffix}`;
      const question = (
        await (
          await page.request.post("/api/questions", {
            data: {
              connectionId,
              name: reportName,
              sql: "SELECT 'a,b' AS label, {{scale:number}} AS v",
              params:{scale:"7"},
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
      const pinned = (
        await (
          await page.request.post(`/api/dashboards/${board}/cards`, {
            data: { questionId: question },
          })
        ).json()
      ).data.cards[0].id;

      await page.reload();
      await tree.waitForTreeLoad();
      await boards.openItem(boardName);
      const grid = page.getByTestId("dashboard-grid");
      const item = grid.locator("[data-grid-id]");
      const card = page.getByTestId("ai-board-card");
      await test.step("Only edit mode exposes drag and resize", async () => {
        await expect(card).toBeVisible();
        await expect(grid.locator(".react-resizable-handle")).toHaveCount(0);
        await page.getByTestId("dashboard-edit").click();
        await expect(grid.locator(".react-resizable-handle-se")).toBeVisible();
      });

      const drag = async (selector: string, dx: number, dy: number) => {
        const rect = await grid.locator(selector).boundingBox();
        if (!rect) throw new Error("Missing grid control");
        const x = rect.x + rect.width / 2;
        const y = rect.y + rect.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + dx, y + dy, { steps: 10 });
        await page.mouse.up();
      };
      const saved =
        await test.step("Save a taller card at a new position", async () => {
          const response = page.waitForResponse(
            (r) =>
              r.url().endsWith(`/dashboards/${board}/layout`) &&
              r.request().method() === "PUT" &&
              r.request().postDataJSON().cards[0].x > 0,
          );
          await drag(".react-resizable-handle-se", -60, 64);
          await drag(".board-drag", 100, 64);
          const result = await response;
          expect(result.ok()).toBeTruthy();
          const cell = (await result.json()).data.cards[0];
          expect(cell.id).toBe(pinned);
          expect(cell.h).toBe(5);
          expect(cell.y).toBeGreaterThan(0);
          return cell;
        });

      await test.step("Reload the same dimensions and show a static public grid", async () => {
        await page.reload();
        await tree.waitForTreeLoad();
        await boards.openItem(boardName);
        await expect(item).toHaveCSS("height", `${saved.h * 64 - 8}px`);
        const share = await page.request.post(
          `/api/dashboards/${board}/shares`,
          { data: {} },
        );
        const token = (await share.json()).data.token;
        const visitor = await browser.newPage();
        await visitor.goto(new URL(`/share/${token}`, page.url()).href);
        const shared = visitor.getByTestId("dashboard-grid");
        await expect(shared.locator("[data-grid-id]")).toHaveCSS(
          "height",
          `${saved.h * 64 - 8}px`,
        );
        await expect(shared.locator(".react-resizable-handle")).toHaveCount(0);
        await expect(shared.getByTestId("shared-card")).toContainText("7");
        await visitor.close();
      });
      await test.step("Add a heading, edit a Markdown note and check the public output", async () => {
        await page.getByTestId("dashboard-edit").click();
        const add = async (kind: string, content: string) => {
          await page.getByTestId("add-" + kind).click();
          await page.getByTestId("board-text-input").fill(content);
          await page.getByTestId("save-board-text").click();
          await expect(page.getByTestId("board-text-input")).toHaveCount(0);
        };
        await add("heading", "Planning");
        await add("markdown", "Initial note");
        const note = card.filter({ hasText: "Initial note" });
        await note.getByTestId("board-edit-text").click();
        await page
          .getByTestId("board-text-input")
          .fill(
            "**Completed** [docs](https://example.org/docs) [unsafe](javascript:alert(1)) <script>alert(1)</script> ![tracking](https://example.org/pixel.png)",
          );
        await page.getByTestId("save-board-text").click();
        await expect(page.getByTestId("board-text-input")).toHaveCount(0);
        await expect(
          grid.getByRole("heading", { name: "Planning" }),
        ).toBeVisible();
        await expect(grid.locator("strong")).toHaveText("Completed");
        const share = await page.request.post(
          `/api/dashboards/${board}/shares`,
          { data: {} },
        );
        const token = (await share.json()).data.token;
        const visitor = await browser.newPage();
        try {
          await visitor.goto(new URL(`/share/${token}`, page.url()).href);
          const publicBoard = visitor.getByTestId("dashboard-grid");
          await expect(
            publicBoard.getByRole("heading", { name: "Planning" }),
          ).toBeVisible();
          await expect(publicBoard.locator("strong")).toHaveText("Completed");
          await expect(
            publicBoard.getByRole("link", { name: "docs" }),
          ).toHaveAttribute("href", "https://example.org/docs");
          await expect(
            publicBoard.locator("script, img, a[href^='javascript:']"),
          ).toHaveCount(0);
        } finally {
          await visitor.close();
        }
        await page.getByTestId("dashboard-edit").click();
      });

      await test.step("Create a tab, move a card, reorder, rename and delete while preserving input",async()=>{
        await page.getByTestId('param-scale').fill('19');
        await page.getByTestId('param-scale').press('Enter');
        await page.getByTestId("dashboard-edit").click();
        const editor=page.getByTestId("dashboard-manage-tabs");
        await editor.click();
        await page.getByTestId("add-tab").click();
        await page.getByTestId("tab-name").last().fill("Details");
        await page.getByTestId("tab-up").last().click();
        await page.getByTestId(`move-card-${pinned}`).getByRole("combobox").click();
        await page.getByRole("option",{name:"Details",exact:true}).click();
        await page.getByTestId("save-tabs").click();
        const tabs=page.getByTestId("dashboard-tabs");
        await expect(tabs.getByRole("tab").first()).toHaveText("Details");
        await expect(card).toHaveCount(1);
        await tabs.getByRole("tab",{name:"Main",exact:true}).click();
        await expect(card).toHaveCount(2);
        await expect(page.getByTestId("param-scale")).toHaveValue("19");
        await editor.click();
        await page.getByTestId("tab-name").first().fill("Metrics");
        await page.getByTestId("save-tabs").click();
        await expect(tabs.getByRole("tab").first()).toHaveText("Metrics");
        await expect(card.getByTestId("ai-chart")).toContainText("19");
        const share=await page.request.post(`/api/dashboards/${board}/shares`,{data:{}});
        const token=(await share.json()).data.token;
        const visitor=await browser.newPage();
        try{
          await visitor.goto(new URL(`/share/${token}`,page.url()).href);
          await expect(visitor.getByTestId("shared-card")).toHaveCount(1);
          await visitor.getByRole("tab",{name:"Main",exact:true}).click();
          await expect(visitor.getByTestId("shared-card")).toHaveCount(2);
          await expect(visitor.getByTestId("board-text").locator("strong")).toHaveText("Completed");
        }finally{await visitor.close();}
        await editor.click();
        await page.getByTestId("delete-tab").first().click();
        await page.getByTestId("save-tabs").click();
        await expect(tabs).toHaveCount(0);
        await expect(card).toHaveCount(3);
        await page.getByTestId("dashboard-edit").click();
      });

      await test.step("Duplicate the card and open its source report", async () => {
        await page.getByTestId("dashboard-edit").click();
        await card.filter({has:page.getByTestId("board-open-report")}).first().getByTestId("board-duplicate-card").click();
        await expect(card).toHaveCount(4);
        await card.last().getByTestId("board-open-report").click();
        await expect(page.getByTestId("ai-report-title")).toHaveValue(
          reportName,
        );
      });
    });
  } finally {
    removeSqliteDbFile(dbPath);
  }
});
