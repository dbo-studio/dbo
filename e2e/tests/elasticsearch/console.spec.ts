import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import locales from "../../../frontend/src/locales/en.json";
import { j } from "../../helpers/nosql";
import { SqlEditorPage } from "../../pages";
import { es, fillEditor, useElastic } from "./_case";

const openEditor = (page: Page): Promise<void> => new SqlEditorPage(page).open();

/** The query editor tab with REST requests, and how Safe Mode rates each request. */
test.describe("Elasticsearch query editor", () => {
  const e = useElastic("con");

  test("runs several requests, stops at a failure, and pasting runs nothing", async ({ page }) => {
    await e.openApp(page);
    await openEditor(page);
    let runs = 0;
    page.on("request", (r) => {
      if (r.url().includes("/nosql/tools/cli/run") && !r.postData()?.includes("_cat/indices")) runs += 1;
    });

    await fillEditor(page, "elastic-editor", `GET /${e.s.index}/_count\n\nPOST /${e.s.index}/_search\n{\n  "query": { "term": { "city": "Rome" } }\n}\n`);
    await page.waitForTimeout(500);
    expect(runs).toBe(0);

    await page.getByTestId("run-query").click();
    const out = page.getByTestId("elastic-result");
    await test.step("hits come back as a grid, and as JSON on request", async () => {
      await expect(out.getByRole("cell", { name: "Bob Stone" })).toBeVisible({ timeout: 15000 });
      await expect(out.getByRole("columnheader").first()).toHaveText("_id");
      await page.getByTestId("elastic-view-json").click();
      await expect(out).toContainText('"hits"');
    });
    await out.getByRole("button", { name: /_count · 200/ }).click();
    await expect(out).toContainText('"count": 3');

    await fillEditor(page, "elastic-editor", `GET /${e.s.index}-missing/_search\n\nDELETE /${e.s.index}/_doc/1\n`);
    await page.keyboard.press("Alt+Enter");
    // The batch holds a delete, so Safe Mode asks before any of it runs.
    await page.getByRole("button", { name: "Run anyway" }).click();
    await expect(out.getByRole("alert")).toContainText("no such index");
    expect((await es("GET", `/${e.s.index}/_doc/1`)).status).toBe(200);

    await fillEditor(page, "elastic-editor", "not a request");
    await page.getByTestId("run-query").click();
    await expect(out.getByRole("alert")).toContainText("start with a method and path");
  });

  test("the toolbar saves, formats and exports; saved queries and history open in the editor", async ({ page }) => {
    await e.openApp(page);
    await openEditor(page);
    const editor = page.getByTestId("elastic-editor");
    await fillEditor(page, "elastic-editor", `POST /${e.s.index}/_search\n{"query":{"term":{"age":12345678901234567890}}}`);
    await page.getByRole("button", { name: "Beautify", exact: true }).click();
    await expect(editor).toContainText('"age": 12345678901234567890');

    await fillEditor(page, "elastic-editor", `POST /${e.s.index}/_search`);
    await page.getByTestId("run-query").click();
    await expect(page.getByTestId("elastic-result").getByRole("cell", { name: "Alice Smith" })).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Export", exact: true }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: "CSV" }).click();
    expect(readFileSync(await (await download).path(), "utf8")).toContain("Alice Smith");

    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText(locales.query_saved_successfully)).toBeVisible();
    await fillEditor(page, "elastic-editor", "GET /");
    await page.getByRole("tab", { name: "Queries" }).click();
    // An unnamed query is listed by its first 20 characters.
    await page.getByText(`POST /${e.s.index}/_search`.slice(0, 20), { exact: true }).first().dblclick();
    await expect(page.locator(".view-lines").first()).toContainText("_search");
  });

  test("saving a search as a report runs it there", async ({ page }) => {
    await e.openApp(page);
    await openEditor(page);
    await fillEditor(page, "elastic-editor", `POST /${e.s.index}/_search`);
    await page.getByTestId("save-as-report").click();
    await expect(page.getByText("3 rows")).toBeVisible({ timeout: 20000 });
  });

  test("a request that names a script is flagged", async ({ page }) => {
    await e.openApp(page);
    await openEditor(page);
    await expect(page.getByTestId("es-script-warning")).toHaveCount(0);
    await fillEditor(page, "elastic-editor", 'POST /x/_search\n{ "query": { "script": { "script": "true" } } }');
    await expect(page.getByTestId("es-script-warning")).toBeVisible();
  });

  test("Safe Mode rates every kind of request", async ({ page }) => {
    const i = `/${e.s.index}`;
    const read = [
      "GET /", "GET /_cat/indices", "GET /_cluster/health", `GET ${i}/_mapping`, `GET ${i}/_doc/1`, `HEAD ${i}`,
      `POST ${i}/_search\n{"query":{"match_all":{}}}`, `POST ${i}/_count`, `POST ${i}/_analyze\n{"text":"a"}`, `POST ${i}/_validate/query`,
      `POST ${i}/_field_caps?fields=*`, `POST ${i}/_explain/1\n{"query":{"match_all":{}}}`, "POST /_mget\n{\"docs\":[]}", `POST /_msearch\n{}\n{"size":0}`,
    ];
    const write = [
      `PUT ${i}/_doc/9\n{"age":1}`, `POST ${i}/_doc\n{"age":1}`, `POST ${i}/_update/1\n{"doc":{"age":1}}`, `PUT ${i}/_mapping\n{"properties":{}}`,
      `PUT ${i}/_settings\n{"index":{"refresh_interval":"2s"}}`, `POST ${i}/_refresh`, `POST ${i}/_flush`, `GET ${i}/_refresh`, `PUT ${i}-new`,
      `POST /_aliases\n{"actions":[]}`, `POST /_bulk\n{"index":{"_index":"a"}}\n{"delete":{"x":1}}`,
      `POST ${i}/_search\n{"query":{"script":{"script":"true"}}}`, `POST ${i}/_search\n{"query":{"\\u0073cript":{"script":"true"}}}`,
      `POST /_reindex\n{"source":{"index":"a"},"dest":{"index":"b","op_type":"create"}}`,
    ];
    const destructive = [
      `DELETE ${i}`, `DELETE ${i}/_doc/1`, `POST ${i}/_delete_by_query\n{"query":{"match_all":{}}}`, `POST ${i}/_update_by_query`, `POST ${i}/_close`,
      `POST ${i}/_forcemerge`, "POST /_cluster/reroute", "PUT /_cluster/settings\n{}", "POST /_snapshot/r/s/_restore", "DELETE /_index_template/t",
      `POST /_bulk\n{"delete":{"_index":"a","_id":"1"}}`, `POST /_reindex\n{"source":{"index":"a"},"dest":{"index":"b"}}`,
      `POST /_aliases\n{"actions":[{"remove_index":{"index":"a"}}]}`, "DELETE /_security/user/u", "POST /_something_new",
      `GET /\n\nDELETE ${i}`,
    ];
    const blocked = [
      "DELETE /_all", "DELETE /*", "DELETE /%2A", "DELETE /%5Fall", "DELETE /logs-*", "DELETE /a,*", "DELETE /", "POST /_all/_delete_by_query\n{}",
      "POST /_all/_close", "POST /*/_close", `POST /_aliases\n{"actions":[{"remove_index":{"index":"*"}}]}`, "DELETE /_index_template/*", "DELETE /_data_stream/*",
    ];

    // "safe" asks about reads too, "alert_write" about destructive only: together they tell the classes apart.
    const answer = async (input: string): Promise<{ status: number; message: string }> => {
      const res = await e.api(page).cli(input);
      return { status: res.status(), message: ((await res.json()) as { message: string }).message };
    };
    for (const input of blocked) expect((await answer(input)).message, input).toBe("safe_mode_blocked");
    await e.setMode(page, "alert_write");
    for (const input of destructive) expect((await answer(input)).message, input).toBe("safe_mode_confirm_required");
    for (const input of blocked) expect((await answer(input)).message, input).toBe("safe_mode_blocked");
    for (const input of read) expect((await answer(input)).status, input).toBe(200);
    for (const input of write) {
      const res = await answer(input);
      expect([200, 403], input).toContain(res.status);
      if (res.status === 403) expect(res.message, input).toBe("safe_mode_confirm_required");
    }
    await e.setMode(page, "silent");
    expect((await es("GET", `/${e.s.index}/_count`)).body.count).toBeGreaterThanOrEqual(3);
  });

  test("a body can follow the path on the same line, as the terminal needs", async ({ page }) => {
    const res = await e.api(page).cli(`POST /${e.s.index}/_search {"query":{"term":{"city":"Rome"}}}`);
    const { output } = await j(res);
    expect(output[0].status).toBe(200);
    expect(output[0].body).toContain("Bob Stone");
    expect((await e.api(page).cli("GET http://other-host/")).status()).toBe(400);
    expect((await e.api(page).cli(`GET /${e.s.index}/_search?source={"size":1}&source_content_type=application/json`)).status()).toBe(400);
  });
});
