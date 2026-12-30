import { expect, type Page, test } from "@playwright/test";
import { getDbConfig } from "../../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import { ensureSqliteDbFile, removeSqliteDbFile } from "../../helpers/objectFormSqliteLifecycle";
import { withConnectionCleanup } from "../../helpers/safeCleanup";
import { ConnectionPage, SqlEditorPage } from "../../pages";

/** What typing in the SQL editor feels like: suggestions, tabs and undo. */
test.describe("Editor typing SQLite", () => {
  async function withEditor(
    page: Page,
    suffix: string,
    run: (editor: SqlEditorPage) => Promise<void>,
  ): Promise<void> {
    const connectionName = `editor-typing-${suffix}`;
    const dbPath = `/tmp/dbo-e2e-editor-typing-${suffix}.db`;
    await withConnectionCleanup(page, connectionName, async () => {
      try {
        const connectionPage = new ConnectionPage(page);
        ensureSqliteDbFile(dbPath);
        await connectionPage.goto();
        await connectionPage.waitForReady();
        await connectionPage.setupConnection(getDbConfig("sqlite", connectionName, dbPath));
        const editor = new SqlEditorPage(page);
        await editor.open();
        await run(editor);
      } finally {
        removeSqliteDbFile(dbPath);
      }
    });
  }

  test("each tab keeps its own text and undo history", async ({ page }, testInfo) => {
    await withEditor(page, uniqueTestSuffix(testInfo), async (editor) => {
      const tabs = page.getByTestId("workspace-tab-icon-query");

      await editor.focus();
      await page.keyboard.type("SELECT 'first'");
      await page.getByRole("button", { name: "sql", exact: true }).click();
      await expect(tabs).toHaveCount(2);
      await expect.poll(() => editor.getMonacoValue()).toBe("");
      await editor.focus();
      await page.keyboard.type("SELECT 'second'");

      await tabs.nth(0).click();
      await expect.poll(() => editor.getMonacoValue()).toBe("SELECT 'first'");
      await tabs.nth(1).click();
      await expect.poll(() => editor.getMonacoValue()).toBe("SELECT 'second'");

      await tabs.nth(0).click();
      await editor.focus();
      await page.keyboard.press("Control+z");
      // How much one undo takes back is Monaco's choice; it must stay in this tab's text.
      expect(await editor.getMonacoValue()).toMatch(/^SELECT(?!.*(?:first|second))/);
    });
  });

  test("fast typing on a slow machine keeps every character in order", async ({ page }, testInfo) => {
    await withEditor(page, uniqueTestSuffix(testInfo), async (editor) => {
      const session = await page.context().newCDPSession(page);
      await session.send("Emulation.setCPUThrottlingRate", { rate: 6 });
      for (let round = 0; round < 4; round++) {
        await editor.typeQuery("");
        await editor.focus();
        await page.keyboard.type("SELECT 'first'");
        await expect.poll(() => editor.getMonacoValue()).toBe("SELECT 'first'");
      }
    });
  });

  test("suggestions follow the statement and do not wait for the catalog", async ({ page }, testInfo) => {
    let releaseCatalog = (): void => undefined;
    const catalogHeld = new Promise<void>((resolve) => (releaseCatalog = resolve));
    await page.route("**/api/query/autocomplete*", async (route) => {
      await catalogHeld;
      const response = await route.fetch();
      const body = await response.json();
      body.data.tables = ["users", "orders"];
      body.data.columns = { users: ["id", "nickname"], orders: ["id", "total"] };
      await route.fulfill({ response, json: body });
    });

    await withEditor(page, uniqueTestSuffix(testInfo), async (editor) => {
      await test.step("Keywords work while the tables are loading", async () => {
        await editor.focus();
        await page.keyboard.type("sel");
        await expect(editor.suggestions.filter({ hasText: "select" })).toBeVisible();
        await expect(page.getByTestId("editor-catalog-loading")).toBeVisible();
        await page.keyboard.press("Tab");
        expect(await editor.getMonacoValue()).toBe("select");
      });

      await test.step("The table list opens by itself once they arrive", async () => {
        await page.keyboard.type(" * from ");
        releaseCatalog();
        await expect(editor.suggestions.filter({ hasText: "users" })).toBeVisible();
        await expect(editor.suggestions.filter({ hasText: "orders" })).toBeVisible();
        await expect(page.getByTestId("editor-catalog-loading")).toHaveCount(0);
      });

      await test.step("An alias leads to its own columns", async () => {
        await page.keyboard.type("users u where u.");
        await expect(editor.suggestions).toHaveCount(2);
        await page.keyboard.type("nick");
        await page.keyboard.press("Enter");
        expect(await editor.getMonacoValue()).toBe("select * from users u where u.nickname");
      });

      await test.step("Columns are known before FROM is reached", async () => {
        await editor.typeQuery("select  from orders");
        await editor.focus();
        await page.keyboard.press("Home");
        for (let i = 0; i < 7; i++) await page.keyboard.press("ArrowRight");
        await page.keyboard.type("tot");
        await expect(editor.suggestions.filter({ hasText: "total" })).toBeVisible();
        await page.keyboard.press("Escape");
      });

      await test.step("Valid SQL is not underlined, an open quote is", async () => {
        await editor.typeQuery("select 'a(b', 1");
        await page.waitForTimeout(1000); // past the validation delay
        await expect(page.locator(".squiggly-error, .squiggly-warning")).toHaveCount(0);
        await editor.typeQuery("select 'a");
        await expect(page.locator(".squiggly-error")).toHaveCount(1);
      });
    });
  });
});
