import { expect, test, type Page } from "@playwright/test";
import { bulk, es, fillEditor, openTool, target, useElastic } from "./_case";

/** Index administration, copies, templates and snapshots. */
test.describe("Elasticsearch index admin", () => {
  const e = useElastic("adm");

  const menu = async (page: Page, ...path: string[]): Promise<void> => {
    await (await e.indexNode(page)).click({ button: "right" });
    for (const [i, name] of path.entries()) {
      const item = page.getByRole("menuitem", { name, exact: true });
      if (i < path.length - 1) await item.hover();
      else await item.click();
    }
  };

  test("creates an index from the form", async ({ page }) => {
    await e.openApp(page);
    await page.getByTestId("tree-node-indices").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Create index" }).click();
    const name = `${e.s.index}-made`;
    await page.getByLabel("es-index-name").fill(name);
    await page.getByLabel("es-index-replicas").fill("0");
    await fillEditor(page, "es-index-body", '{"mappings":{"properties":{"tag":{"type":"keyword"}}}}');
    await page.getByTestId("es-index-create").click();
    await expect(page.getByTestId("browse-tab")).toBeVisible({ timeout: 15000 });
    const made = (await es("GET", `/${name}`)).body[name];
    expect(made.mappings.properties.tag.type).toBe("keyword");
    expect(made.settings.index.number_of_replicas).toBe("0");
  });

  test("mapping, settings, aliases and stats have their pages", async ({ page }) => {
    await e.openApp(page);
    await menu(page, "Mapping");
    await expect(page.getByTestId("es-mapping")).toContainText("name.keyword");
    await page.getByTestId("es-mapping-view-add").click();
    await fillEditor(page, "es-mapping-editor", '{"properties":{"score":{"type":"float"}}}');
    await page.getByRole("button", { name: "Add fields" }).last().click();
    await expect(page.getByTestId("es-mapping")).toContainText("score");

    await menu(page, "Settings");
    await expect(page.getByTestId("es-settings-editor")).toContainText("number_of_replicas");
    await fillEditor(page, "es-settings-editor", '{"index.number_of_replicas":"0","index.refresh_interval":"7s"}');
    await page.getByTestId("es-settings").getByRole("button", { name: "Save" }).click();
    await expect.poll(async () => (await es("GET", `/${e.s.index}/_settings`)).body[e.s.index].settings.index.refresh_interval).toBe("7s");

    await menu(page, "Aliases");
    await page.getByLabel("es-alias-name").fill(`${e.s.index}-al`);
    await page.getByLabel("es-alias-filter").fill("city:Paris");
    await page.getByRole("button", { name: "Add alias" }).click();
    await expect(page.getByTestId("es-aliases").getByRole("cell", { name: `${e.s.index}-al` })).toBeVisible();
    expect((await es("GET", `/${e.s.index}-al/_count`)).body.count).toBe(2);
    await page.getByTestId("es-aliases").getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Remove alias" }).click();
    await page.getByRole("button", { name: "Remove alias" }).last().click();
    await expect.poll(async () => (await es("GET", `/_alias/${e.s.index}-al`)).status).toBe(404);

    await menu(page, "Stats");
    await expect(page.getByTestId("es-stats")).toContainText("Size of primaries");
  });

  test("close, open and delete ask first; delete needs the name", async ({ page }) => {
    await e.openApp(page);
    const status = async (): Promise<string> => (await es("GET", `/_cat/indices/${e.s.index}?format=json&h=status&expand_wildcards=all`)).body[0]?.status;
    await menu(page, "Index actions", "Close index");
    await page.getByRole("button", { name: "Close index" }).click();
    await expect.poll(status).toBe("close");
    await expect(page.getByText("Operation", { exact: false }).or(page.getByText(/success/i)).first()).toBeVisible();
    await menu(page, "Index actions", "Open index");
    await page.getByRole("button", { name: "Open index" }).click();
    await expect.poll(status).toBe("open");

    await menu(page, "Delete index");
    const dialog = page.getByTestId("es-delete-index");
    await expect(dialog.getByRole("button", { name: "Delete index" })).toBeDisabled();
    await dialog.getByLabel("confirm-index-name").fill(e.s.index);
    await dialog.getByRole("button", { name: "Delete index" }).click();
    await expect.poll(async () => (await es("HEAD", `/${e.s.index}`)).status).toBe(404);
    await expect(page.locator(`[data-node-id="${e.s.index}"]`)).toHaveCount(0);
  });

  test("reindex shows progress and a clone keeps the source writable", async ({ page }) => {
    await e.openApp(page);
    await menu(page, "Index actions", "Copy index");
    await page.getByLabel("es-copy-dest").fill(`${e.s.index}-re`);
    await page.getByLabel("es-copy-filter").fill("city:Paris");
    await page.getByRole("button", { name: "Start" }).click();
    await expect(page.getByTestId("es-copy-result")).toContainText("All documents were copied", { timeout: 20000 });
    await expect(page.getByTestId("es-copy-progress")).toContainText("2 / 2 (100%)");
    expect((await es("GET", `/${e.s.index}-re/_count`)).body.count).toBe(2);
    await page.getByRole("button", { name: "Close", exact: true }).click();

    await menu(page, "Index actions", "Copy index");
    await page.getByTestId("es-copy-mode-clone").click();
    await page.getByLabel("es-copy-dest").fill(`${e.s.index}-cl`);
    await page.getByRole("button", { name: "Start" }).click();
    await expect(page.getByTestId("es-copy-index")).toHaveCount(0, { timeout: 30000 });
    expect((await es("GET", `/${e.s.index}-cl/_count`)).body.count).toBe(3);
    for (const index of [e.s.index, `${e.s.index}-cl`]) {
      expect((await es("POST", `/${index}/_doc`, { age: 1 })).status, index).toBe(201);
    }
  });

  test("a running reindex can be cancelled", async ({ page }) => {
    await bulk(e.s.index, Array.from({ length: 3000 }, (_, i) => ({ _id: `n${i}`, city: "Many" })));
    // Slow on purpose: small batches, few per second.
    const started = await es("POST", "/_reindex?wait_for_completion=false&requests_per_second=100", {
      source: { index: e.s.index, size: 100 },
      dest: { index: `${e.s.index}-slow` },
    });
    await e.openApp(page);
    await openTool(page, "Tasks");
    const row = page.getByTestId("es-tasks").getByRole("row").filter({ hasText: `${e.s.index}-slow` });
    await expect(row).toContainText("/ 3,003", { timeout: 15000 });
    await row.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Cancel task" }).click();
    await page.getByRole("button", { name: "Cancel task" }).last().click();
    await expect.poll(async () => (await es("GET", `/_tasks/${started.body.task}`)).body.completed, { timeout: 30000 }).toBe(true);
    expect((await es("GET", `/_tasks/${started.body.task}`)).body.response.canceled).toBeTruthy();
  });

  test("templates are listed, created, edited and deleted", async ({ page }) => {
    const name = `${e.s.index}-tpl`;
    await e.openApp(page);
    await openTool(page, "Templates");
    await page.getByRole("button", { name: "New template" }).click();
    await page.getByLabel("es-template-name").fill(name);
    await fillEditor(page, "es-template-editor", `{"index_patterns":["${name}-*"],"template":{"settings":{"number_of_replicas":0}}}`);
    await page.getByRole("button", { name: "Save" }).click();
    const row = page.getByTestId("es-templates").getByRole("row").filter({ hasText: name });
    await expect(row).toBeVisible();
    expect((await es("GET", `/_index_template/${name}`)).status).toBe(200);
    await row.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await page.getByRole("button", { name: "Delete" }).last().click();
    await expect.poll(async () => (await es("GET", `/_index_template/${name}`)).status).toBe(404);
  });

  test("a snapshot is taken and restored under a new name after typing its name", async ({ page }) => {
    const repo = `${e.s.index}-repo`;
    await es("PUT", `/_snapshot/${repo}`, { type: "fs", settings: { location: `/tmp/snapshots/${repo}` } });
    try {
      await es("PUT", `/_snapshot/${repo}/snap-1?wait_for_completion=true`, { indices: e.s.index, include_global_state: false });
      await e.openApp(page);
      await openTool(page, "Snapshots");
      const view = page.getByTestId("es-snapshots");
      const row = view.getByRole("row").filter({ hasText: "snap-1" });
      await expect(row).toContainText("SUCCESS", { timeout: 15000 });
      await row.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "Restore" }).click();
      const dialog = page.getByTestId("es-restore");
      await dialog.getByLabel("es-restore-prefix").fill(`${e.s.index}-back-`);
      await expect(dialog.getByRole("button", { name: "Restore" })).toBeDisabled();
      await dialog.getByLabel("es-restore-confirm").fill("snap-1");
      await dialog.getByRole("button", { name: "Restore" }).click();
      await expect.poll(async () => (await es("GET", `/${e.s.index}-back-${e.s.index}/_count`)).body.count, { timeout: 20000 }).toBe(3);
      if (target !== "opensearch") await expect(view).toContainText("Snapshot policies");
    } finally {
      await es("DELETE", `/_snapshot/${repo}/snap-1`);
      await es("DELETE", `/_snapshot/${repo}`);
    }
  });
});
