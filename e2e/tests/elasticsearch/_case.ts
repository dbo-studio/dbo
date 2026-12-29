import { expect, test, type Page } from "@playwright/test";
import { SAFE_MODE_PASSWORD } from "../../fixtures/safeMode";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import { apiUrl, headers, j, nosql } from "../../helpers/nosql";
import { ConnectionPage } from "../../pages";
import type { SafeModeValue } from "../../pages/SafeModePage";

const host = process.env.ES_TEST_HOST ?? "127.0.0.1";
const open = (env: string, port: string): string => `http://${host}:${process.env[env] ?? port}`;

/** The clusters of the `elasticsearch` compose profile. `ES_TARGET` runs every spec against another one. */
export const CLUSTERS = {
  es7: { url: open("ES7_TEST_PORT", "49207"), type: "elasticsearch", flavor: "Elasticsearch", version: /^7\./ },
  es8: { url: open("ES8_TEST_PORT", "49208"), type: "elasticsearch", flavor: "Elasticsearch", version: /^8\./ },
  es9: { url: open("ES9_TEST_PORT", "49209"), type: "elasticsearch", flavor: "Elasticsearch", version: /^9\./ },
  opensearch: { url: open("OPENSEARCH_TEST_PORT", "49202"), type: "opensearch", flavor: "OpenSearch", version: /^2\./ },
} as const;

export type ClusterName = keyof typeof CLUSTERS;
export const target = (process.env.ES_TARGET ?? "es8") as ClusterName;
export const cluster = CLUSTERS[target];
export const isOpenSearch = cluster.type === "opensearch";

/** Talks to the cluster directly, to prepare data and to check what the app really did. */
export async function es(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(cluster.url + path, {
    method,
    headers: { "content-type": path.includes("_bulk") ? "application/x-ndjson" : "application/json" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text };
}

export const PEOPLE = {
  mappings: {
    properties: {
      name: { type: "text", fields: { keyword: { type: "keyword" } } },
      city: { type: "keyword" },
      age: { type: "integer" },
      joined: { type: "date" },
    },
  },
  settings: { number_of_shards: 1, number_of_replicas: 0 },
};

export async function bulk(index: string, docs: ({ _id?: string } & Record<string, unknown>)[]): Promise<void> {
  const lines = docs.flatMap(({ _id, ...doc }) => [JSON.stringify({ index: { _index: index, _id } }), JSON.stringify(doc)]);
  const res = await es("POST", "/_bulk?refresh=true", `${lines.join("\n")}\n`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  expect(res.body.errors, JSON.stringify(res.body)).toBe(false);
}

export const samplePeople = [
  { _id: "1", name: "Alice Smith", city: "Paris", age: 30, joined: "2024-01-05" },
  { _id: "2", name: "Bob Stone", city: "Rome", age: 41, joined: "2024-01-20" },
  { _id: "3", name: "Carol Smith", city: "Paris", age: 52, joined: "2024-03-02" },
];

/** One connection and one index per test. Every index that starts with the test's own name is deleted afterwards. */
export function useElastic(tag: string, { seed = true }: { seed?: boolean } = {}) {
  const s = { name: "", id: 0, index: "" };

  test.beforeEach(async ({ page }, testInfo) => {
    const suffix = uniqueTestSuffix(testInfo).replace(/[^a-z0-9]/gi, "-").toLowerCase();
    s.index = `e2e-${tag}-${suffix}`.slice(0, 80);
    s.name = `es-${suffix}`;
    if (seed) {
      expect((await es("PUT", `/${s.index}`, PEOPLE)).status).toBe(200);
      await bulk(s.index, samplePeople);
    }

    const res = await page.request.post(`${apiUrl()}/connections`, {
      data: { name: s.name, type: cluster.type, options: { uri: cluster.url, authType: "none", password: "" }, rememberPassword: true },
      headers,
    });
    expect(res.ok(), await res.text()).toBeTruthy();
    const list = (await j(await page.request.get(`${apiUrl()}/connections`, { headers }))) as { id: number; name: string }[];
    s.id = list.find((c) => c.name === s.name)!.id;
  });

  test.afterEach(async () => {
    const list = await es("GET", `/_cat/indices/${s.index}*?format=json&h=index&expand_wildcards=all`);
    for (const row of Array.isArray(list.body) ? (list.body as { index: string }[]) : []) {
      if (row.index.startsWith(s.index)) await es("DELETE", `/${row.index}`);
    }
  });

  const setMode = async (page: Page, safeMode: SafeModeValue): Promise<void> => {
    if (safeMode !== "silent") {
      const set = await page.request.post(`${apiUrl()}/safe-mode/password`, {
        data: { password: SAFE_MODE_PASSWORD, confirm: SAFE_MODE_PASSWORD },
        headers,
      });
      expect([200, 409], await set.text()).toContain(set.status());
    }
    const patch = await page.request.patch(`${apiUrl()}/connections/${s.id}`, {
      data: { safeMode, safeModePassword: SAFE_MODE_PASSWORD },
      headers,
    });
    expect(patch.ok(), await patch.text()).toBeTruthy();
  };

  return {
    s,
    setMode,
    api: (page: Page, index = s.index) => nosql(page, s.id, index),
    /** Opens the app on this connection. */
    openApp: async (page: Page): Promise<void> => {
      const cp = new ConnectionPage(page);
      await cp.goto();
      await cp.waitForReady();
      await cp.openSwitcher();
      await cp.getConnectionItem(s.name).click();
      await openRoot(page, s.name);
    },
    /** Shows the index in the tree. */
    indexNode: async (page: Page, index = s.index) => {
      const node = page.locator(`[data-node-id="${index}"]`).first();
      const group = page.getByTestId("tree-node-indices");
      if ((await group.getAttribute("aria-expanded")) !== "true") await group.click();
      await page.getByPlaceholder(/search/i).first().fill(index);
      await expect(node).toBeVisible({ timeout: 15000 });
      return node;
    },
  };
}

/** Opens the connection's root node, unless it is open already. */
export async function openRoot(page: Page, name: string): Promise<void> {
  await expect(page.getByRole("treeitem").first()).toBeVisible({ timeout: 30000 });
  const indices = page.getByTestId("tree-node-indices");
  if (!(await indices.isVisible().catch(() => false))) await page.getByTestId(`tree-node-${name.toLowerCase()}`).click();
  await expect(indices).toBeVisible({ timeout: 15000 });
}

/** Opens a page of the tree's Cluster group (Health, Tasks, Templates, Snapshots, Console, SQL). */
export async function openTool(page: Page, title: string): Promise<void> {
  const node = page.locator('[data-node-id^="#tool:"]').filter({ hasText: title });
  if (!(await node.isVisible().catch(() => false))) await page.getByTestId("tree-node-cluster").click();
  await node.dblclick();
}

/** Replaces the text of the Monaco editor inside `box`. */
export async function fillEditor(page: Page, testId: string, text: string): Promise<void> {
  const editor = page.getByTestId(testId).locator(".monaco-editor").first();
  await expect(editor).toBeVisible({ timeout: 20000 });
  await editor.click();
  // The browser says it is Windows on every host, and Monaco picks its shortcuts by that.
  await page.keyboard.press("Control+A");
  // Pasted, not typed: typing makes the editor close brackets and quotes on its own.
  await editor.locator("textarea.inputarea, .native-edit-context").first().evaluate((el, value) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", value);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, text);
  // The editor takes a paste in a moment later.
  await expect
    .poll(() =>
      editor.evaluate((el) => {
        const { monaco } = window as unknown as { monaco: { editor: { getEditors: () => { getDomNode: () => Node | null; getValue: () => string }[] } } };
        return monaco.editor.getEditors().find((m) => m.getDomNode() === el)?.getValue().replace(/\r\n/g, "\n");
      }),
    )
    .toBe(text);
}

type Line = { type: string; label?: string; content?: string };
export const readLines = (text: string): Line[] => text.split("\n").filter(Boolean).map((line) => JSON.parse(line) as Line);
