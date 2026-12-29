import { expect, test, type Page } from "@playwright/test";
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

const connectionId = async (page: Page, name: string): Promise<number> => {
  const connections = (await (await page.request.get("/api/connections")).json()) as {
    data: Array<{ id: number; name: string }>;
  };
  return connections.data.find((item) => item.name === name)?.id as number;
};

const tableCount = async (page: Page, id: number, table: string): Promise<string> =>
  JSON.stringify(
    await (
      await page.request.post("/api/query/raw", {
        data: {
          connectionId: id,
          query: `SELECT COUNT(*) AS n FROM sqlite_master WHERE name = '${table}'`,
        },
      })
    ).json(),
  );

const openAgent = async (page: Page, llmUrl: string): Promise<void> => {
  const settingsPage = new SettingsPage(page);
  await settingsPage.openRightSidebar();
  await page.getByTestId("ai-empty-quick-setup").click();
  await expect(settingsPage.aiSetupForm()).toBeVisible({ timeout: 15000 });
  await saveAiSetup(page, "sk-e2e-fake-key");
  await pointProviderAtFakeLlm(page, llmUrl);
  await page.getByTestId("ai-expand-to-agent").click();
  await setAiMode(page, "agent");
};

const send = async (page: Page, text: string): Promise<void> => {
  const composer = page.getByTestId("ai-chat-input");
  await composer.fill(text);
  await composer.press("Enter");
};

/** The agent backs up, restores and copies across connections; anything that overwrites waits for the user. */
test.describe("AI Agent backup actions", () => {
  test("A copy into another connection runs only after the target name is typed", async ({
    page,
  }, testInfo) => {
    test.setTimeout(150_000);
    const suffix = uniqueTestSuffix(testInfo)
      .replace(/[^a-z0-9_]/gi, "_")
      .toLowerCase();
    const sourceName = `ai-copy-src-${suffix}`;
    const targetName = `ai-copy-dst-${suffix}`;
    const table = `orders_${suffix}`;
    const sourcePath = `/tmp/dbo-e2e-ai-copy-src-${suffix}.db`;
    const targetPath = `/tmp/dbo-e2e-ai-copy-dst-${suffix}.db`;
    ensureSqliteDbFile(sourcePath);
    ensureSqliteDbFile(targetPath);

    const llm = new FakeLlm();
    const llmUrl = await llm.start();

    try {
      await withConnectionCleanup(page, targetName, async () => {
        await withConnectionCleanup(page, sourceName, async () => {
          const connectionPage = new ConnectionPage(page);
          await clearActiveAiProfile(page);
          await connectionPage.goto();
          await connectionPage.waitForReady();
          await connectionPage.setupConnection(
            getDbConfig("sqlite", targetName, targetPath),
          );
          await connectionPage.setupConnection(
            getDbConfig("sqlite", sourceName, sourcePath),
          );
          const sourceId = await connectionId(page, sourceName);
          const targetId = await connectionId(page, targetName);
          await page.request.post("/api/query/raw", {
            data: {
              connectionId: sourceId,
              query: `CREATE TABLE ${table} (id INTEGER PRIMARY KEY)`,
            },
          });

          await openAgent(page, llmUrl);

          await test.step("The agent is offered the backup tools", async () => {
            llm.script = {
              name: "copy_database",
              args: {
                sourceConnectionId: sourceId,
                targetConnectionId: targetId,
                targetDatabase: "main",
              },
            };
            await send(page, `copy ${sourceName} into ${targetName}`);
            const card = page.getByTestId("ai-action-card");
            await expect(card).toHaveAttribute("data-status", "pending", {
              timeout: 15000,
            });
            expect(llm.offeredTools.at(-1)).toEqual(
              expect.arrayContaining([
                "list_connections",
                "create_backup",
                "restore_backup",
                "copy_database",
              ]),
            );
          });

          await test.step("Nothing is copied before approval", async () => {
            expect(await tableCount(page, targetId, table)).toContain('"n":0');
          });

          await test.step("Approve waits for the exact target name", async () => {
            const approve = page.getByTestId("ai-action-approve");
            const confirm = page.locator('input[name="ai-action-confirm"]');
            await expect(approve).toBeDisabled();
            await confirm.fill("main");
            await expect(approve).toBeDisabled();
            // SQLite confirms with the connection name, as on the Backup page.
            await confirm.fill(targetName);
            await expect(approve).toBeEnabled();
            await approve.click();
          });

          await test.step("The copy runs as a backup and a restore", async () => {
            await expect(page.getByTestId("ai-action-card")).toHaveAttribute(
              "data-status",
              "queued",
            );
            const jobs = page.getByTestId("ai-action-job");
            await expect(jobs).toHaveCount(2);
            await expect(jobs.nth(0)).toHaveAttribute("data-status", "completed", {
              timeout: 60000,
            });
            await expect(jobs.nth(1)).toHaveAttribute("data-status", "completed", {
              timeout: 60000,
            });
            expect(await tableCount(page, targetId, table)).toContain('"n":1');
          });
        });
      });
    } finally {
      removeSqliteDbFile(sourcePath);
      removeSqliteDbFile(targetPath);
      await llm.stop();
    }
  });

  test("A backup runs at once and offers a download", async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const suffix = uniqueTestSuffix(testInfo)
      .replace(/[^a-z0-9_]/gi, "_")
      .toLowerCase();
    const name = `ai-backup-${suffix}`;
    const dbPath = `/tmp/dbo-e2e-ai-backup-${suffix}.db`;
    ensureSqliteDbFile(dbPath);

    const llm = new FakeLlm();
    const llmUrl = await llm.start();

    try {
      await withConnectionCleanup(page, name, async () => {
        const connectionPage = new ConnectionPage(page);
        await clearActiveAiProfile(page);
        await connectionPage.goto();
        await connectionPage.waitForReady();
        await connectionPage.setupConnection(getDbConfig("sqlite", name, dbPath));
        await openAgent(page, llmUrl);

        llm.script = { name: "create_backup", args: {} };
        await send(page, "back up this database");

        const card = page.getByTestId("ai-action-card");
        await expect(card).toHaveAttribute("data-kind", "backup", {
          timeout: 15000,
        });
        await expect(page.getByTestId("ai-action-job")).toHaveAttribute(
          "data-status",
          "completed",
          { timeout: 60000 },
        );

        const download = page.waitForEvent("download");
        await page.getByTestId("ai-action-download").click();
        expect((await download).suggestedFilename()).toMatch(/\.sqlite/);
      });
    } finally {
      removeSqliteDbFile(dbPath);
      await llm.stop();
    }
  });
});
