import { expect, test } from "@playwright/test";
import { getDbConfig } from "../../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import {
  clearActiveAiProfile,
  saveAiSetup,
  setAiMode,
} from "../../helpers/aiSetup";
import { FakeLlm, pointProviderAtFakeLlm } from "../../helpers/fakeLlm";
import {
  ensureSqliteDbFile,
  removeSqliteDbFile,
} from "../../helpers/objectFormSqliteLifecycle";
import { withConnectionCleanup } from "../../helpers/safeCleanup";
import { ConnectionPage, SettingsPage } from "../../pages";

/** Native menu is off in the shell: the composer and the messages need their own Copy / Select all. */
test.describe("AI chat text context menu", () => {
  test("composer and messages open Copy and Select all", async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    const suffix = uniqueTestSuffix(testInfo)
      .replace(/[^a-z0-9_]/gi, "_")
      .toLowerCase();
    const connectionName = `ai-ctxmenu-${suffix}`;
    const dbPath = `/tmp/dbo-e2e-ai-ctxmenu-${suffix}.db`;
    ensureSqliteDbFile(dbPath);

    const llm = new FakeLlm();
    const llmUrl = await llm.start();

    try {
      await withConnectionCleanup(page, connectionName, async () => {
        const connectionPage = new ConnectionPage(page);
        const settingsPage = new SettingsPage(page);

        await clearActiveAiProfile(page);
        await connectionPage.goto();
        await connectionPage.waitForReady();
        await connectionPage.setupConnection(
          getDbConfig("sqlite", connectionName, dbPath),
        );
        await settingsPage.openRightSidebar();
        await page.getByTestId("ai-empty-quick-setup").click();
        await expect(settingsPage.aiSetupForm()).toBeVisible({
          timeout: 15000,
        });
        await saveAiSetup(page, "sk-e2e-fake-key");
        await pointProviderAtFakeLlm(page, llmUrl);
        await setAiMode(page, "agent");

        const composer = page.getByTestId("ai-chat-input");
        await test.step("Composer menu has Cut, Copy, Paste, Select all", async () => {
          await composer.fill("hello menu");
          await composer.click({ button: "right" });
          for (const name of ["cut", "copy", "paste", "select-all"]) {
            await expect(
              page.getByTestId(`context-menu-item-${name}`),
            ).toBeVisible();
          }
          await page.keyboard.press("Escape");
          await expect(page.getByTestId("context-menu-item-copy")).toHaveCount(0);
        });

        await test.step("Message menu has Copy and Select all", async () => {
          await composer.press("Enter");
          const message = page.getByTestId("ai-sticky-user");
          await expect(message).toContainText("hello menu", {
            timeout: 15000,
          });
          await message.click({ button: "right", force: true });
          await expect(page.getByTestId("context-menu-item-copy")).toBeVisible();
          await expect(
            page.getByTestId("context-menu-item-select-all"),
          ).toBeVisible();
          await expect(page.getByTestId("context-menu-item-cut")).toHaveCount(0);
        });
      });
    } finally {
      removeSqliteDbFile(dbPath);
      await llm.stop();
    }
  });
});
