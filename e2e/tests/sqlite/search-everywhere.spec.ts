import { expect, test } from "@playwright/test";
import { getDbConfig } from "../../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import { connectionIdByName, rawQuery } from "../../helpers/backupApi";
import {
  ensureSqliteDbFile,
  removeSqliteDbFile,
} from "../../helpers/objectFormSqliteLifecycle";
import { withConnectionCleanup } from "../../helpers/safeCleanup";
import { ConnectionPage } from "../../pages";

test.describe("Search Everywhere SQLite", () => {
  test("finds objects, columns and saved queries, remembers them and crosses connections", async ({
    page,
  }, testInfo) => {
    const suffix = uniqueTestSuffix(testInfo);
    const first = `search-a-${suffix}`;
    const second = `search-b-${suffix}`;
    const files = [first, second].map((name) => `/tmp/dbo-e2e-${name}.db`);
    files.forEach(ensureSqliteDbFile);
    const orders = `user_orders_${suffix}`;
    const other = `warehouse_${suffix}`;
    const saved = `monthly revenue ${suffix}`;

    const palette = page.getByTestId("command-palette");
    const input = page.getByTestId("command-palette-input");
    const options = page.getByRole("option");
    const tabs = page.locator(
      '[data-testid^="workspace-tab-"]:not([data-testid^="workspace-tab-icon-"])',
    );
    const open = async (text: string): Promise<void> => {
      await page.keyboard.press("Alt+K");
      await input.fill(text);
    };

    await withConnectionCleanup(page, first, async () => {
      await withConnectionCleanup(page, second, async () => {
        const connectionPage = new ConnectionPage(page);
        await connectionPage.goto();
        await connectionPage.waitForReady();
        for (const [i, name] of [first, second].entries()) {
          await connectionPage.setupConnection(
            getDbConfig("sqlite", name, files[i]),
          );
        }
        const firstId = await connectionIdByName(page, first);
        const secondId = await connectionIdByName(page, second);
        await rawQuery(
          page,
          firstId,
          `CREATE TABLE ${orders} (id INT, shipping_email TEXT)`,
        );
        await rawQuery(page, secondId, `CREATE TABLE ${other} (id INT)`);
        const created = await page.request.post("/api/saved", {
          data: { connectionId: firstId, name: saved, query: "SELECT 1" },
        });
        expect(created.ok(), await created.text()).toBeTruthy();

        // The second connection is current after setup; go back to the first.
        await test.step("@name switches connection and opens there", async () => {
          await open(`@${first} ${orders}`);
          await expect(options.first()).toContainText(orders);
          await page.keyboard.press("Enter");
          await expect(palette).toBeHidden();
          await expect(tabs.filter({ hasText: orders }).first()).toBeVisible();
        });

        await test.step("abbreviations match, and an empty query lists what was opened", async () => {
          await open("usrord");
          await expect(options.first()).toContainText(orders);
          await input.fill("");
          await expect(options.first()).toContainText(orders);
          await page.keyboard.press("Escape");
          await page.reload();
          await connectionPage.waitForReady();
          await page.keyboard.press("Alt+K");
          await expect(palette).toContainText("Recent");
          await expect(options.first()).toContainText(orders);
          await page.keyboard.press("Escape");
        });

        await test.step("Shift+Enter opens the structure", async () => {
          const before = await tabs.count();
          await open(`kind:table ${orders}`);
          await expect(options.first()).toContainText(orders);
          await page.keyboard.press("Shift+Enter");
          await expect(tabs).toHaveCount(before + 1);
        });

        await test.step("a column is listed by kind and by table.column, and opens its table", async () => {
          await open("kind:column shipping");
          await expect(options.first()).toContainText("shipping_email");
          await input.fill(`${orders}.ship`);
          await expect(
            page.getByRole("option", { name: /shipping_email/ }),
          ).toBeVisible();
          await page.keyboard.press("Enter");
          await expect(palette).toBeHidden();
          await expect(
            page.getByRole("columnheader", { name: /shipping_email/ }),
          ).toBeInViewport();
        });

        await test.step("# finds saved queries", async () => {
          const before = await tabs.count();
          await open("#monthly");
          await expect(options.first()).toContainText(saved);
          await page.keyboard.press("Enter");
          await expect(tabs).toHaveCount(before + 1);
        });

        await test.step("Tab cycles the tabs and > lists actions only", async () => {
          await page.keyboard.press("Alt+K");
          await page.keyboard.press("Tab");
          await expect(
            palette.getByRole("button", { name: "Objects", exact: true }),
          ).toHaveAttribute("aria-pressed", "true");
          await page.keyboard.press("Shift+Tab");
          await input.fill("> settings");
          await expect(
            page.getByRole("option", { name: /Open settings/ }),
          ).toBeVisible();
          await expect(
            page.getByRole("option", { name: new RegExp(orders) }),
          ).toHaveCount(0);
          await page.keyboard.press("Escape");
          await expect(palette).toBeHidden();
        });

        await test.step("a dropped table leaves the results", async () => {
          await rawQuery(page, firstId, `DROP TABLE ${orders}`);
          await expect(async () => {
            await page.keyboard.press("Escape");
            await open(`kind:table ${orders}`);
            await expect(palette).toContainText("Nothing matches.", {
              timeout: 2000,
            });
          }).toPass({ timeout: 30_000 });
        });
      });
    });

    files.forEach(removeSqliteDbFile);
  });
});
