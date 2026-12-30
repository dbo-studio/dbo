import { expect, test } from "@playwright/test";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import { pointProviderAtFakeLlm } from "../../helpers/fakeLlm";
import { defineQueryPlanTests, withPlanTable } from "../../helpers/queryPlanSuite";
import { SafeModePage } from "../../pages";

defineQueryPlanTests("postgresql");

test("advice can be dismissed or taken to the assistant, and measuring asks first on production", async ({ page }, testInfo) => {
  await withPlanTable(page, "postgresql", uniqueTestSuffix(testInfo), async ({ editor, table, connectionName }) => {
    const plan = page.getByTestId("query-plan");
    const safeMode = new SafeModePage(page);
    const explain = async (): Promise<void> => {
      await editor.typeQuery(`SELECT id FROM ${table} WHERE code = 7`);
      await page.getByTestId("query-explain").click();
      await expect(plan.getByTestId("plan-tip")).toHaveCount(1);
    };

    // Nothing is sent, so the assistant only needs to look set up.
    await pointProviderAtFakeLlm(page, "http://127.0.0.1:1/v1");
    await page.reload();
    await expect(editor.editor).toBeVisible();

    // An estimate is only judged for a table with statistics.
    await editor.typeQuery(`ANALYZE ${table}`);
    await editor.runQuery();

    await test.step("A dismissed tip goes away", async () => {
      await explain();
      await plan.getByTestId("plan-tip").getByRole("button", { name: "Dismiss" }).click();
      await expect(plan.getByTestId("plan-tip")).toHaveCount(0);
    });

    await test.step("Ask AI fills the message and does not send it", async () => {
      await plan.getByRole("button", { name: "Ask AI about this plan" }).click();
      await expect(page.getByTestId("ai-chat-input")).toContainText("Explain this query plan");
      await expect(page.getByTestId("ai-chat-input")).toContainText("Seq Scan");
    });

    await test.step("Measuring on production waits for a yes", async () => {
      const api = process.env.PLAYWRIGHT_API_URL ?? "";
      const headers = { "X-Client-Mode": "web" };
      const list = await (await page.request.get(`${api}/connections`, { headers })).json();
      const { id } = list.data.find(({ name }: { name: string }) => name === connectionName);
      const setEnv = async (env: string): Promise<void> => {
        const patched = await page.request.patch(`${api}/connections/${id}`, { data: { env }, headers });
        expect(patched.ok(), await patched.text()).toBe(true);
      };

      await setEnv("prod");
      await page.reload();
      await expect(editor.editor).toBeVisible();
      await explain();
      await plan.getByTestId("plan-analyze").click();
      await expect(safeMode.confirmTitle).toBeVisible();
      await safeMode.cancelButton.click();
      await expect(plan.getByTestId("plan-summary")).toContainText("Estimated, not run");
      await plan.getByTestId("plan-analyze").click();
      await safeMode.runAnywayButton.click();
      await expect(plan.getByTestId("plan-summary")).toContainText("Measured");
    });

    // Writes on production are locked, and the cleanup has a table to drop.
    await editor.typeQuery(`DROP TABLE ${table}`);
    await editor.clickRun();
    const dialog = page.getByTestId("prod-unlock-dialog");
    await dialog.getByLabel("prod-unlock-confirm").fill(connectionName);
    const dropped = page.waitForResponse(
      (response) => response.url().endsWith("/api/query/raw") && response.request().postDataJSON().query.startsWith("DROP") && response.ok(),
    );
    await dialog.getByRole("button", { name: "Unlock for 15 minutes" }).click();
    await dropped;
  });
});
