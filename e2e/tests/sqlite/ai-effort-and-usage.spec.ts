import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { getDbConfig } from "../../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import { clearActiveAiProfile } from "../../helpers/aiSetup";
import { FakeLlm } from "../../helpers/fakeLlm";
import {
  ensureSqliteDbFile,
  removeSqliteDbFile,
} from "../../helpers/objectFormSqliteLifecycle";
import { withConnectionCleanup } from "../../helpers/safeCleanup";
import { ConnectionPage, SettingsPage } from "../../pages";

const FAKE_AGENT = path.resolve(__dirname, "../../fixtures/fake-agent.mjs");

const send = async (page: Page, text: string): Promise<void> => {
  const composer = page.getByTestId("ai-chat-input");
  await composer.fill(text);
  await composer.press("Enter");
};

test.describe("AI reasoning effort and token usage analytics", () => {
  test("configures effort, forwards it to providers, and displays usage breakdown and charts", async ({
    page,
  }, testInfo) => {
    test.setTimeout(150_000);
    const suffix = uniqueTestSuffix(testInfo)
      .replace(/[^a-z0-9_]/gi, "_")
      .toLowerCase();
    const connectionName = `ai-usage-${suffix}`;
    const dbPath = `/tmp/dbo-e2e-ai-usage-${suffix}.db`;
    ensureSqliteDbFile(dbPath);

    const llm = new FakeLlm();
    llm.models = ["fake-model", "fake-model-mini"];
    llm.usage = {
      prompt_tokens: 420,
      completion_tokens: 180,
      total_tokens: 600,
      prompt_tokens_details: { cached_tokens: 120 },
      completion_tokens_details: { reasoning_tokens: 60 },
    };
    const url = await llm.start();

    try {
      await withConnectionCleanup(page, connectionName, async () => {
        const connectionPage = new ConnectionPage(page);
        const settingsPage = new SettingsPage(page);
        const form = page.getByTestId("ai-provider-form");

        await clearActiveAiProfile(page);
        await page.request.delete("/api/ai/usage");

        await connectionPage.goto();
        await connectionPage.waitForReady();
        await connectionPage.setupConnection(
          getDbConfig("sqlite", connectionName, dbPath),
        );

        await test.step("Configure OpenAI with High reasoning effort in Settings", async () => {
          await settingsPage.open();
          await settingsPage.navigateTo("AI");
          await page.getByTestId("ai-provider-openai").click();
          await form.getByTestId("ai-provider-url").fill(url);
          await form.getByTestId("ai-provider-api-key").fill("sk-usage-test");
          await form.getByTestId("ai-provider-test").click();
          await expect(page.getByTestId("ai-connection-result")).toContainText(
            "2 models available",
          );
          await form.getByTestId("ai-model-input").fill("fake-model");
          await page
            .getByRole("option", { name: "fake-model", exact: true })
            .click();

          await form.getByTestId("ai-provider-effort").click();
          await page.getByRole("option", { name: "High", exact: true }).click();
          await form.getByTestId("ai-provider-save").click();
          await expect(
            page.getByTestId("ai-provider-status-openai"),
          ).toHaveText("In use");
          await settingsPage.close();
        });

        await test.step("Chat forwards High effort, then composer picker switches to Low", async () => {
          await settingsPage.openRightSidebar();
          await expect(page.getByTestId("ai-effort-picker")).toContainText(
            "High",
          );

          llm.reply = { text: "high-effort-answer", wordDelayMs: 5 };
          await send(page, "Hello high effort");
          await expect(page.getByText("high-effort-answer")).toBeVisible({
            timeout: 30000,
          });
          expect(llm.requestedEfforts.at(-1)).toBe("high");

          await page.getByTestId("ai-effort-picker").click();
          await page.getByTestId("ai-effort-option-low").click();
          await expect(page.getByTestId("ai-effort-picker")).toContainText(
            "Low",
          );

          llm.usage = {
            prompt_tokens: 200,
            completion_tokens: 50,
            total_tokens: 250,
            prompt_tokens_details: { cached_tokens: 80 },
            completion_tokens_details: { reasoning_tokens: 10 },
          };
          llm.reply = { text: "low-effort-answer", wordDelayMs: 5 };
          await send(page, "Hello low effort");
          await expect(page.getByText("low-effort-answer")).toBeVisible({
            timeout: 30000,
          });
          expect(llm.requestedEfforts.at(-1)).toBe("low");
        });

        await test.step("Run a local agent turn so both API and Agent appear in Usage", async () => {
          await settingsPage.open();
          await settingsPage.navigateTo("AI");
          await page.getByTestId("ai-provider-claude_code").click();
          await form.getByTestId("ai-provider-url").fill(FAKE_AGENT);
          await expect(page.getByTestId("ai-connection-result")).toContainText(
            "models available",
            { timeout: 15000 },
          );
          await form.getByTestId("ai-provider-save").click();
          await expect(
            page.getByTestId("ai-provider-status-claude_code"),
          ).toHaveText("In use");
          await settingsPage.close();

          await send(page, "no tool needed");
          await expect(
            page.getByText(/Fake agent: nothing to call/),
          ).toBeVisible({ timeout: 30000 });
        });

        await test.step("Settings -> AI -> Usage shows KPIs, chart, provider/model/effort breakdown, and clears cleanly", async () => {
          await settingsPage.open();
          await settingsPage.navigateTo("AI");
          await page.getByRole("radio", { name: "Usage" }).click();

          await expect(page.getByTestId("ai-usage-panel")).toBeVisible();
          await expect(page.getByTestId("ai-usage-kpi-requests")).toContainText(
            "3",
          );
          await expect(page.getByTestId("ai-usage-kpi-cache")).toContainText(
            "200",
          );
          // Cached tokens are part of the prompt: 200 of the 620 API tokens, plus the agent's estimated prompt.
          const usage = (await (
            await page.request.get("/api/ai/usage?days=7")
          ).json()) as {
            data: { summary: { inputTokens: number; cacheHitRate: number } };
          };
          const { inputTokens, cacheHitRate } = usage.data.summary;
          expect(inputTokens).toBeGreaterThanOrEqual(620);
          expect(cacheHitRate).toBeCloseTo((200 / inputTokens) * 100, 0);
          await expect(page.getByTestId("ai-usage-chart")).toBeVisible();

          // Switch chart metric and range pills
          await page.getByTestId("ai-usage-metric-requests").click();
          await page.getByTestId("ai-usage-metric-tokens").click();
          await page.getByTestId("ai-usage-range-30").click();
          await page.getByTestId("ai-usage-range-7").click();

          // Breakdowns show both OpenAI API and Claude Code local agent
          const byProvider = page.getByTestId("ai-usage-by-provider");
          await expect(byProvider).toContainText("OpenAI");
          await expect(byProvider).toContainText("Claude Code");

          const byModel = page.getByTestId("ai-usage-by-model");
          await expect(byModel).toContainText("fake-model");

          // Effort comparison shows both High and Low
          const byEffort = page.getByTestId("ai-usage-by-effort");
          await expect(byEffort).toContainText("High");
          await expect(byEffort).toContainText("Low");

          await expect(page.getByTestId("ai-usage-recent-row")).toHaveCount(3);

          // Clear usage history
          await page.getByTestId("ai-usage-clear").click();
          await page.getByTestId("ai-usage-clear-confirm").click();
          await expect(page.getByTestId("ai-usage-empty")).toBeVisible();
        });
      });
    } finally {
      await page.request.delete("/api/ai/usage");
      await clearActiveAiProfile(page);
      await llm.stop();
      removeSqliteDbFile(dbPath);
    }
  });
});
