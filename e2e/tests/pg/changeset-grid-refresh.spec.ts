import { expect, test } from "@playwright/test";
import { getDbConfig } from "../../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import { clearActiveAiProfile, setAiMode } from "../../helpers/aiSetup";
import { applyChangeset, proposeChangeset } from "../../helpers/changeset";
import { FakeLlm, pointProviderAtFakeLlm } from "../../helpers/fakeLlm";
import { withConnectionCleanup } from "../../helpers/safeCleanup";
import {
  ConnectionPage,
  DataBrowserPage,
  DataGridPage,
  SettingsPage,
} from "../../pages";

test("an applied agent change reaches the open data tab", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const suffix = uniqueTestSuffix(testInfo)
    .replace(/[^a-z0-9_]/gi, "_")
    .toLowerCase();
  const connectionName = `cs-grid-${suffix}`;
  const table = `e2e_grid_${suffix}`;
  const llm = new FakeLlm();
  const llmUrl = await llm.start();

  try {
    await withConnectionCleanup(page, connectionName, async () => {
      const connectionPage = new ConnectionPage(page);
      await clearActiveAiProfile(page);
      await connectionPage.goto();
      await connectionPage.waitForReady();
      await connectionPage.setupConnection(
        getDbConfig("postgresql", connectionName),
      );
      const connections = (await (
        await page.request.get("/api/connections")
      ).json()) as { data: Array<{ id: number; name: string }> };
      const connectionId = connections.data.find(
        (item) => item.name === connectionName,
      )?.id;
      const raw = async (query: string) =>
        expect(
          (
            await page.request.post("/api/query/raw", {
              data: { connectionId, query, confirmed: true },
            })
          ).status(),
          query,
        ).toBe(200);

      await raw(`CREATE TABLE public.${table} (id int PRIMARY KEY, name text)`);
      try {
        await raw(`INSERT INTO public.${table} VALUES (1, 'first')`);
        await pointProviderAtFakeLlm(page, llmUrl);
        await page.reload();
        await connectionPage.waitForReady();

        await test.step("the API returns the new column right after the apply", async () => {
          const columns = async () => {
            const response = await page.request.post("/api/query/run", {
              data: {
                connectionId,
                nodeId: `default.public.${table}`,
                limit: 10,
                page: 1,
                columns: [],
                filters: [],
                sorts: [],
              },
            });
            return (
              (await response.json()) as {
                data: { columns: Array<{ name: string }> };
              }
            ).data.columns.map((column) => column.name);
          };
          expect(await columns()).toEqual(["id", "name"]);
          // Every pooled connection has run the query, so a plan cached on any of them would fail after the change.
          await Promise.all(Array.from({ length: 12 }, columns));
          // The column cache is written in the background.
          await page.waitForTimeout(300);
          const proposal = await proposeChangeset(
            page,
            llm,
            connectionId as number,
            [
              {
                op: "add_column",
                table,
                column: { name: "note", type: "text" },
              },
            ],
            { database: "default", schema: "public" },
          );
          llm.script = null;
          expect((await applyChangeset(page, proposal)).status()).toBe(200);
          expect.soft(await columns()).toEqual(["id", "name", "note"]);
        });

        await new DataBrowserPage(page).openTableFromTree(
          ["default", "public"],
          table,
        );
        const grid = page.getByTestId("data-grid");
        await expect(grid.getByText("name", { exact: true })).toBeVisible();

        await new SettingsPage(page).openRightSidebar();
        await setAiMode(page, "agent");
        const applyFromChat = async (column: string) => {
          llm.queue = [
            {
              name: "propose_schema_change",
              args: {
                schema: "public",
                ops: [
                  {
                    op: "add_column",
                    table,
                    column: { name: column, type: "text" },
                  },
                ],
              },
            },
          ];
          await page.getByTestId("ai-chat-input").fill(`add ${column}`);
          await page.getByTestId("ai-chat-input").press("Enter");
          await page.getByTestId("ai-dock-apply-all").click({ timeout: 15000 });
          await page.getByTestId("ai-dock-execute").click();
          await expect(page.getByTestId("ai-changeset-dock")).toHaveCount(0, {
            timeout: 15000,
          });
        };

        await test.step("the open grid shows the new column by itself", async () => {
          await applyFromChat("gift_message");
          // Only the columns in view are rendered.
          const container = page.getByTestId("data-grid-container");
          await expect(async () => {
            await container.evaluate((el) => (el.scrollLeft = el.scrollWidth));
            await expect(
              grid.getByText("gift_message", { exact: true }),
            ).toBeVisible({ timeout: 500 });
          }).toPass({ timeout: 15000 });
          await container.evaluate((el) => (el.scrollLeft = 0));
        });

        await test.step("a grid with unsaved edits keeps them", async () => {
          await new DataGridPage(page).editCell("first", "unsaved edit");
          let reran = false;
          page.on("request", (request) => {
            reran ||= request.url().includes("/api/query/run");
          });
          const autocomplete = page.waitForResponse((response) =>
            response.url().includes("/api/query/autocomplete"),
          );
          await applyFromChat("second_note");
          // The grid would run its query again right after this one.
          await autocomplete;
          await page.waitForTimeout(500);
          expect(reran).toBe(false);
          await expect(
            grid.getByText("unsaved edit", { exact: true }),
          ).toBeVisible();
        });
      } finally {
        await raw(`DROP TABLE IF EXISTS public.${table}`);
      }
    });
  } finally {
    await llm.stop();
  }
});
