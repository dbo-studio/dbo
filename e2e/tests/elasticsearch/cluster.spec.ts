import { expect, test } from "@playwright/test";
import { SqlEditorPage } from "../../pages";
import { es, fillEditor, isOpenSearch, openTool, useElastic } from "./_case";

/** Cluster health with reasons, shards, SQL, aggregation charts and the query tools. */
test.describe("Elasticsearch cluster and query views", () => {
  const e = useElastic("clu");

  test("red and yellow indices are listed with their reason, in the page and the tree", async ({ page }) => {
    await es("PUT", `/${e.s.index}-yellow`, { settings: { number_of_replicas: 1 } });
    // No node has this attribute, so the primary has nowhere to go.
    await es("PUT", `/${e.s.index}-red?wait_for_active_shards=0&timeout=1s`, {
      settings: { number_of_replicas: 0, "index.routing.allocation.require.nowhere": "x" },
    });
    await e.openApp(page);
    await openTool(page, "Health");
    await expect(page.getByTestId("es-health")).toHaveText("red", { timeout: 15000 });
    await expect(page.getByTestId("es-health-reason")).toContainText("primary");
    const bad = page.getByTestId("es-bad-indices");
    await expect(bad.getByRole("row").filter({ hasText: `${e.s.index}-red` })).toContainText("Primary shards missing: 1");
    await expect(bad.getByRole("row").filter({ hasText: `${e.s.index}-yellow` })).toContainText("Replica shards not assigned: 1 (INDEX_CREATED)");

    await page.getByTestId("es-cluster-tabs-nodes").click();
    await expect(page.getByTestId("es-cluster")).toContainText("Heap");
    await page.getByTestId("es-cluster-tabs-shards").click();
    await page.getByLabel("es-shard-filter").fill(`${e.s.index}-red`);
    await expect(page.getByTestId("es-cluster").getByRole("row").filter({ hasText: "UNASSIGNED" })).toHaveCount(1);

    const node = await e.indexNode(page, `${e.s.index}-red`);
    await expect(node.getByTestId("tree-health")).toHaveAttribute("data-health", "red");
  });

  test("SQL runs and shows a table", async ({ page }) => {
    await e.openApp(page);
    await new SqlEditorPage(page).open();
    const quote = isOpenSearch ? "`" : '"';
    await fillEditor(page, "elastic-editor", `SELECT city, COUNT(*) AS n FROM ${quote}${e.s.index}${quote} GROUP BY city ORDER BY city`);
    await page.getByTestId("run-query").click();
    const result = page.getByTestId("elastic-result");
    await expect(result.getByRole("row").filter({ hasText: "Paris" })).toContainText("2", { timeout: 15000 });
    await expect(page.getByTestId("elastic-result-info")).toContainText("2 rows");
  });

  test("an aggregation is drawn as a chart and becomes a report", async ({ page }) => {
    await e.openApp(page);
    await (await e.indexNode(page)).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Aggregate", exact: true }).click();
    const pick = async (testId: string, name: string): Promise<void> => {
      await page.getByTestId(testId).click();
      await page.getByRole("option", { name, exact: true }).click();
    };
    await pick("es-agg-field", "city");
    await pick("es-agg-metric", "avg");
    await pick("es-agg-metric-field", "age");
    await page.getByTestId("es-agg-run").click();
    await expect(page.getByTestId("ai-chart")).toHaveAttribute("data-type", "bar", { timeout: 15000 });
    const view = page.getByTestId("es-aggregate");
    await expect(view.getByRole("row").filter({ hasText: "Rome" })).toContainText("41");

    await page.getByTestId("es-agg-report").click();
    await expect(page.getByText("Paris").first()).toBeVisible({ timeout: 20000 });
  });

  test("validate, explain, profile and analyze", async ({ page }) => {
    await e.openApp(page);
    await (await e.indexNode(page)).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Query tools" }).click();
    const run = page.getByTestId("es-tools-run");
    const view = page.getByTestId("es-query-tools");
    await page.getByLabel("es-tools-query").fill('{"term":{"nope":');
    await run.click();
    await expect(page.getByText("This is not a valid JSON object").or(page.getByText(/not valid/i)).first()).toBeVisible();
    await page.getByLabel("es-tools-query").fill("city:Paris");
    await run.click();
    await expect(page.getByTestId("es-tools-result")).toContainText("The query is valid");

    await page.getByTestId("es-query-mode-explain").click();
    await page.getByLabel("es-tools-doc").fill("2");
    await run.click();
    await expect(page.getByTestId("es-tools-result")).toContainText("does not match");

    await page.getByTestId("es-query-mode-profile").click();
    await run.click();
    await expect(view).toContainText("TermQuery");

    await page.getByTestId("es-query-mode-analyze").click();
    await page.getByLabel("es-tools-text").fill("Quick Foxes");
    await run.click();
    await expect(view).toContainText("quick");
    await expect(view).toContainText("foxes");
  });
});
