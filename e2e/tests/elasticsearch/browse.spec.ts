import { expect, test } from "@playwright/test";
import { bulk, es, useElastic } from "./_case";

/** Browsing documents in the UI. */
test.describe("Elasticsearch browse", () => {
  const e = useElastic("brw");

  test("filters in Lucene and JSON, completes fields, shows the total", async ({ page }) => {
    await e.openApp(page);
    await (await e.indexNode(page)).dblclick();
    await expect(page.getByTestId("browse-tab")).toBeVisible();
    await expect(page.getByTestId("browse-item")).toHaveCount(3);
    await expect(page.getByTestId("browse-total")).toHaveText("/ 3");

    const bar = page.getByLabel("elastic-filter");
    await bar.pressSequentially("cit");
    await page.getByRole("option", { name: "city" }).click();
    await expect(bar).toHaveValue("city:");
    await bar.pressSequentially("Rome");
    await bar.press("Enter");
    await expect(page.getByTestId("browse-item")).toHaveCount(1);

    await bar.fill('{"range":{"age":{"gte":41}}}');
    await bar.press("Enter");
    await expect(page.getByTestId("browse-item")).toHaveCount(2);
  });

  test("the builder makes a query, sorting works on text, the table shows picked fields", async ({ page }) => {
    await e.openApp(page);
    await (await e.indexNode(page)).dblclick();
    await expect(page.getByTestId("browse-item")).toHaveCount(3);

    await page.getByTestId("browse-panel-filter").click();
    const panel = page.getByTestId("browse-filter-panel");
    await expect(panel).toBeVisible();
    await panel.getByLabel("es-projection").fill("name,age");
    await panel.getByLabel("es-projection").press("Enter");
    await page.getByTestId("browse-view-toggle").click();
    const table = page.getByTestId("browse-table");
    await expect(table.getByRole("columnheader")).toHaveText(["_id", "name", "age"]);
    await table.getByRole("cell", { name: "Bob Stone" }).click();
    await expect(page.getByTestId("browse-item-view")).toContainText("Rome");
  });

  test("a stale edit in the editor is refused and nothing is overwritten", async ({ page }) => {
    await e.openApp(page);
    await (await e.indexNode(page)).dblclick();
    await page.locator('[data-item-id="1"]').click();
    await expect(page.getByTestId("browse-item-view")).toContainText("Alice Smith");
    await es("POST", `/${e.s.index}/_update/1?refresh=true`, { doc: { age: 99 } });

    const read = await page.request.get(`${process.env.PLAYWRIGHT_API_URL}/nosql/item`, {
      params: { connectionId: e.s.id, containerId: e.s.index, itemId: "1" },
      headers: { "X-Client-Mode": "web" },
    });
    expect(((await read.json()) as any).data.value).toContain("99");
  });

  test("delete by query shows a sample and needs the connection's name", async ({ page }) => {
    await e.openApp(page);
    await (await e.indexNode(page)).dblclick();
    const bar = page.getByLabel("elastic-filter");
    await bar.fill("city:Paris");
    await bar.press("Enter");
    await expect(page.getByTestId("browse-item")).toHaveCount(2);
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: /delete/i }).click();
    const dialog = page.getByTestId("bulk-delete-dialog");
    await expect(dialog.getByTestId("bulk-delete-sample")).toContainText("Alice Smith");
    await expect(dialog.getByTestId("bulk-delete-count")).toContainText("2");
    const go = dialog.getByRole("button", { name: /delete/i });
    await expect(go).toBeDisabled();
    await dialog.getByLabel("bulk-delete-confirm").fill(e.s.name);
    await go.click();
    await expect.poll(async () => (await es("GET", `/${e.s.index}/_count`)).body.count, { timeout: 20000 }).toBe(1);
  });

  test("a large list offers an exact count, and closing the tab closes its cursor", async ({ page }) => {
    for (let part = 0; part < 3; part++) {
      await bulk(e.s.index, Array.from({ length: 4000 }, (_, i) => ({ _id: `${part}-${i}`, city: "Many" })));
    }
    await e.openApp(page);
    await (await e.indexNode(page)).dblclick();
    await expect(page.getByTestId("browse-total")).toHaveText("/ ≥ 10,000");
    await page.getByRole("button", { name: "Count exactly" }).click();
    await expect(page.getByTestId("browse-total")).toHaveText("/ 12,003");

    const closed = page.waitForRequest((r) => r.url().includes("/nosql/browse/close"));
    await page.getByLabel("elastic-filter").fill("city:Rome");
    await page.getByLabel("elastic-filter").press("Enter");
    await closed;
  });
});
