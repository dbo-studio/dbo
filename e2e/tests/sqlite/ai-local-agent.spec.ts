import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { getDbConfig } from "../../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import { clearActiveAiProfile, setAiMode } from "../../helpers/aiSetup";
import {
  ensureSqliteDbFile,
  removeSqliteDbFile,
} from "../../helpers/objectFormSqliteLifecycle";
import { withConnectionCleanup } from "../../helpers/safeCleanup";
import { ConnectionPage, SettingsPage } from "../../pages";

const FAKE_AGENT = path.resolve(__dirname, "../../fixtures/fake-agent.mjs");

const connectionId = async (page: Page, name: string): Promise<number> => {
  const connections = (await (
    await page.request.get("/api/connections")
  ).json()) as {
    data: Array<{ id: number; name: string }>;
  };
  return connections.data.find((item) => item.name === name)?.id as number;
};

const send = async (page: Page, text: string): Promise<void> => {
  const composer = page.getByTestId("ai-chat-input");
  await composer.fill(text);
  await composer.press("Enter");
};

/** A CLI agent installed on the computer chats through DBO's own tools, under the same approval rules. */
test.describe("AI local agent", () => {
  test("Claude Code runs DBO tools and a copy still waits for approval", async ({
    page,
  }, testInfo) => {
    test.setTimeout(150_000);
    const suffix = uniqueTestSuffix(testInfo)
      .replace(/[^a-z0-9_]/gi, "_")
      .toLowerCase();
    const sourceName = `ai-local-src-${suffix}`;
    const targetName = `ai-local-dst-${suffix}`;
    const sourcePath = `/tmp/dbo-e2e-ai-local-src-${suffix}.db`;
    const targetPath = `/tmp/dbo-e2e-ai-local-dst-${suffix}.db`;
    ensureSqliteDbFile(sourcePath);
    ensureSqliteDbFile(targetPath);

    try {
      await withConnectionCleanup(page, targetName, async () => {
        await withConnectionCleanup(page, sourceName, async () => {
          const connectionPage = new ConnectionPage(page);
          const settingsPage = new SettingsPage(page);
          const form = page.getByTestId("ai-provider-form");
          await clearActiveAiProfile(page);
          await connectionPage.goto();
          await connectionPage.waitForReady();
          await connectionPage.setupConnection(
            getDbConfig("sqlite", targetName, targetPath),
          );
          await connectionPage.setupConnection(
            getDbConfig("sqlite", sourceName, sourcePath),
          );

          await test.step("Settings lists local agents apart, and models load on their own", async () => {
            await settingsPage.open();
            await settingsPage.navigateTo("AI");
            await expect(page.getByTestId("ai-providers-agents")).toBeVisible();
            await page.getByTestId("ai-provider-claude_code").click();
            await expect(form.getByTestId("ai-provider-api-key")).toHaveCount(
              0,
            );
            await form.getByTestId("ai-provider-url").fill(FAKE_AGENT);
            await expect(
              page.getByTestId("ai-connection-result"),
            ).toContainText("models available", { timeout: 15000 });
            await form.getByTestId("ai-provider-save").click();
            await expect(
              page.getByTestId("ai-provider-status-claude_code"),
            ).toHaveText("In use");
            await settingsPage.close();
          });

          await test.step("The agent's tool call shows as a card and its answer as text", async () => {
            await settingsPage.openRightSidebar();
            await page.getByTestId("ai-expand-to-agent").click();
            await setAiMode(page, "agent");
            await send(page, "call list_connections");
            await expect(
              page.getByText(/Fake agent used list_connections/),
            ).toBeVisible({
              timeout: 60000,
            });
            await expect(
              page.getByText(/Fake agent used list_connections/),
            ).toContainText(sourceName);
            await expect(
              page.getByTestId("ai-tool-card").first(),
            ).toHaveAttribute("data-tool", "list_connections");
          });

          await test.step("A copy asked by the agent waits for the user", async () => {
            const args = JSON.stringify({
              sourceConnectionId: await connectionId(page, sourceName),
              targetConnectionId: await connectionId(page, targetName),
              targetDatabase: "main",
            });
            await send(page, `call copy_database ${args}`);
            await expect(page.getByTestId("ai-action-card")).toHaveAttribute(
              "data-status",
              "pending",
              { timeout: 60000 },
            );
            await expect(page.getByTestId("ai-action-approve")).toBeDisabled();
          });

          await test.step("A second copy has its own card, and it cannot be answered while the turn streams", async () => {
            const args = JSON.stringify({
              sourceConnectionId: await connectionId(page, targetName),
              targetConnectionId: await connectionId(page, sourceName),
              targetDatabase: "main",
            });
            await expect(page.getByText(/used copy_database/)).toBeVisible();
            await send(page, `slowly call copy_database ${args}`);
            const cards = page.getByTestId("ai-action-card");
            await expect(cards).toHaveCount(2, { timeout: 60000 });
            const second = cards.nth(1);
            await expect(
              page.getByText("Fake agent is still writing."),
            ).toBeVisible();
            const name = second.locator('[name="ai-action-confirm"]');
            await expect(name).toBeDisabled();
            await expect(second.getByTestId("ai-action-reject")).toBeDisabled();
            await expect(name).toBeEnabled({ timeout: 30000 });
            await name.fill(sourceName);
            await expect(second.getByTestId("ai-action-approve")).toBeEnabled();
          });

          await test.step("Answering the second card leaves the first one waiting", async () => {
            const cards = page.getByTestId("ai-action-card");
            const reviewed = page.waitForResponse((res) =>
              res.url().includes("/actions/"),
            );
            await cards.nth(1).getByTestId("ai-action-reject").click();
            const { data } = (await (await reviewed).json()) as {
              data: { status: string; target: { connectionName: string } };
            };
            expect(data.status).toBe("rejected");
            expect(data.target.connectionName).toBe(sourceName);
            await expect(cards.nth(1)).toHaveAttribute(
              "data-status",
              "rejected",
            );
            await expect(cards.nth(0)).toHaveAttribute(
              "data-status",
              "pending",
            );
          });
        });
      });
    } finally {
      await clearActiveAiProfile(page);
      removeSqliteDbFile(sourcePath);
      removeSqliteDbFile(targetPath);
    }
  });
});
