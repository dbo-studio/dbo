import { expect, test } from "@playwright/test";
import { apiUrl, headers, j } from "../../helpers/nosql";
import { bulk, cluster, es, PEOPLE, useElastic } from "./_case";

type Item = { id: string; value: string; meta: Record<string, unknown> };
type BrowsePage = { items: Item[]; nextCursor: string; total?: number; totalCapped?: boolean };

/** The driver through the API: version, tree, documents, paging, conflicts, aliases, transfer. */
test.describe("Elasticsearch driver", () => {
  const e = useElastic("drv");
  const names = (p: BrowsePage): string[] => p.items.map((i) => JSON.parse(i.value).name);
  // Of this test's own index: other workers keep lists open on the same cluster.
  const openContexts = async (): Promise<number> =>
    (await es("GET", `/${e.s.index}/_stats/search`)).body._all.total.search.open_contexts;

  test("ping reports version, flavor and cluster name", async ({ page }) => {
    const res = await page.request.post(`${apiUrl()}/connections/ping`, {
      data: { type: cluster.type, options: { uri: cluster.url, authType: "none" } },
      headers,
    });
    const { serverVersion } = await j(res);
    expect(serverVersion).toMatch(cluster.version);
    expect(serverVersion).toContain(cluster.flavor);
    expect(serverVersion).toContain((await es("GET", "/")).body.cluster_name);
  });

  test("the tree groups the cluster and gives an index its health", async ({ page }) => {
    const root = await j(await page.request.get(`${apiUrl()}/tree`, { params: { connectionId: e.s.id }, headers }));
    expect(root.metadata.health).toMatch(/green|yellow|red/);
    expect(root.children.map((c: any) => c.name)).toEqual(["Cluster", "Indices", "Data streams", "Aliases", "System indices"]);
    const pages = root.children[0].children.map((c: any) => c.name);
    expect(pages).toEqual(["Health", "Tasks", "Templates", "Snapshots"]);

    const group = await j(await page.request.get(`${apiUrl()}/tree`, { params: { connectionId: e.s.id, parentId: "#indices" }, headers }));
    const node = group.children.find((c: any) => c.name === e.s.index);
    expect(node.metadata).toMatchObject({ health: "green", status: "open", docs: 3 });
  });

  test("create, read, edit and delete a document keep field order and big numbers", async ({ page }) => {
    const a = e.api(page);
    const text = '{"zeta":1,"alpha":1234567890123456789,"nested":{"b":1.10,"a":[1,2]}}';
    const made = await a.insert({ id: "doc-1", view: "document", value: text, meta: { kind: "document" } });
    expect(made.ok(), await made.text()).toBeTruthy();
    const read = (await j(await a.get("doc-1"))) as Item;
    expect(read.value).toBe(`{"_id":"doc-1",${text.slice(1)}`);

    const saved = await a.save("doc-1", { value: read.value.replace('"zeta":1', '"zeta":2'), meta: { seqNo: read.meta.seqNo, primaryTerm: read.meta.primaryTerm } });
    expect(saved.ok(), await saved.text()).toBeTruthy();
    expect(((await j(await a.get("doc-1"))) as Item).value).toContain('"zeta":2,"alpha":1234567890123456789');

    expect((await a.remove(["doc-1"])).ok()).toBeTruthy();
    expect((await es("GET", `/${e.s.index}/_doc/doc-1`)).status).toBe(404);
  });

  test("an edit of a document that changed meanwhile is refused with a clear message", async ({ page }) => {
    const a = e.api(page);
    const read = (await j(await a.get("1"))) as Item;
    await es("POST", `/${e.s.index}/_update/1?refresh=true`, { doc: { age: 31 } });
    const res = await a.save("1", { value: read.value.replace("Paris", "Lyon"), meta: { seqNo: read.meta.seqNo, primaryTerm: read.meta.primaryTerm } });
    expect(res.status()).toBe(400);
    expect((await res.json()).message).toContain("changed since you opened it");
    expect((await es("GET", `/${e.s.index}/_doc/1`)).body._source).toMatchObject({ city: "Paris", age: 31 });
  });

  test("pages through every document once and leaves no point in time open", async ({ page }) => {
    await bulk(e.s.index, Array.from({ length: 60 }, (_, i) => ({ _id: `p${i}`, name: `Person ${i}`, city: "Oslo", age: 5 })));
    const before = await openContexts();
    const seen: string[] = [];
    let cursor = "";
    do {
      const p = (await j(await e.api(page).browse({ limit: 25, cursor, sorts: JSON.stringify([{ field: "age", desc: true }]) }))) as BrowsePage;
      if (!cursor) expect(p.total).toBe(63);
      seen.push(...p.items.map((i) => i.id));
      cursor = p.nextCursor;
    } while (cursor);
    expect(seen).toHaveLength(63);
    expect(new Set(seen).size).toBe(63);
    expect(seen.slice(0, 3)).toEqual(["3", "2", "1"]);
    expect(await openContexts()).toBeLessThanOrEqual(before);

    // A list left half-read is closed when the tab goes away.
    const half = (await j(await e.api(page).browse({ limit: 10 }))) as BrowsePage;
    expect(half.nextCursor).not.toBe("");
    expect(await openContexts()).toBeGreaterThan(before);
    await page.request.post(`${apiUrl()}/nosql/browse/close`, { data: { connectionId: e.s.id, containerId: e.s.index, cursor: half.nextCursor }, headers });
    await expect.poll(openContexts, { timeout: 20000 }).toBeLessThanOrEqual(before);
  });

  test("filters take Lucene and Query DSL, and refuse scripts", async ({ page }) => {
    const a = e.api(page);
    expect(names(await j(await a.browse({ filter: "name:smith AND age:[40 TO *]" })))).toEqual(["Carol Smith"]);
    expect(names(await j(await a.browse({ filter: '{"term":{"city":"Rome"}}' })))).toEqual(["Bob Stone"]);
    expect(names(await j(await a.browse({ filter: '{"query":{"term":{"city":"Rome"}}}' })))).toEqual(["Bob Stone"]);
    const projected = (await j(await a.browse({ filter: "city:Rome", projection: "age" }))) as BrowsePage;
    expect(JSON.parse(projected.items[0].value)).toEqual({ _id: "2", age: 41 });
    const script = await a.browse({ filter: '{"script":{"script":"true"}}' });
    expect([400, 403]).toContain(script.status());
    const bad = await a.browse({ filter: "name:(" });
    expect(bad.status()).toBe(400);
    expect((await bad.json()).message).toMatch(/parse/i);
  });

  test("a document behind an alias is saved in its own index", async ({ page }) => {
    const alias = `${e.s.index}-alias`;
    await es("PUT", `/${e.s.index}-b`, PEOPLE);
    await bulk(`${e.s.index}-b`, [{ _id: "x", name: "Dan", city: "Bern", age: 20 }]);
    await es("POST", "/_aliases", { actions: [{ add: { index: `${e.s.index}*`, alias } }] });

    const list = (await j(await e.api(page, alias).browse({ filter: "city:Bern" }))) as BrowsePage;
    const item = list.items[0];
    expect(JSON.parse(item.value)).toMatchObject({ _id: "x", _index: `${e.s.index}-b` });
    const res = await e.api(page, alias).save(item.id, { value: item.value.replace("Bern", "Basel"), meta: item.meta });
    expect(res.ok(), await res.text()).toBeTruthy();
    const after = (await es("GET", `/${e.s.index}-b/_doc/x`)).body._source;
    expect(after.city).toBe("Basel");
    expect(after._index).toBeUndefined();
  });

  test("a document with routing is found, edited and deleted", async ({ page }) => {
    const index = `${e.s.index}-r`;
    await es("PUT", `/${index}`, { settings: { number_of_shards: 5, number_of_replicas: 0 } });
    await es("PUT", `/${index}/_doc/r1?routing=tenant-7&refresh=true`, { v: 1 });
    const item = ((await j(await e.api(page, index).browse())) as BrowsePage).items[0];
    const read = (await j(await e.api(page, index).get(item.id))) as Item;
    expect(read.value).toContain('"v":1');
    expect((await e.api(page, index).save(item.id, { value: read.value.replace('"v":1', '"v":2'), meta: read.meta })).ok()).toBeTruthy();
    expect((await es("GET", `/${index}/_doc/r1?routing=tenant-7`)).body._source).toEqual({ v: 2 });
    expect((await e.api(page, index).remove([item.id])).ok()).toBeTruthy();
    expect((await es("GET", `/${index}/_count`)).body.count).toBe(0);
  });

  test("one field is set and removed without rewriting the rest", async ({ page }) => {
    const a = e.api(page);
    expect((await a.setField("1", ["age"], "33")).ok()).toBeTruthy();
    expect((await es("GET", `/${e.s.index}/_doc/1`)).body._source).toMatchObject({ age: 33, name: "Alice Smith" });
    expect((await a.unsetField("1", ["city"])).ok()).toBeTruthy();
    expect((await es("GET", `/${e.s.index}/_doc/1`)).body._source.city).toBeUndefined();
  });

  test("a data stream is listed, read and exported", async ({ page }) => {
    const stream = `${e.s.index}-ds`;
    await es("PUT", `/_index_template/${stream}`, {
      index_patterns: [stream],
      data_stream: {},
      priority: 500,
      template: { settings: { number_of_replicas: 0 } },
    });
    try {
      await es("POST", `/${stream}/_doc?refresh=true`, { "@timestamp": "2024-01-01T00:00:00Z", message: "hello" });
      const group = await j(await page.request.get(`${apiUrl()}/tree`, { params: { connectionId: e.s.id, parentId: "#streams" }, headers }));
      expect(group.children.map((c: any) => c.name)).toContain(stream);
      expect(((await j(await e.api(page, stream).browse())) as BrowsePage).items[0].value).toContain("hello");
    } finally {
      await es("DELETE", `/_data_stream/${stream}`);
      await es("DELETE", `/_index_template/${stream}`);
    }
  });

  test("export streams every match and import reports the document that failed", async ({ page }) => {
    const file = await page.request.get(`${apiUrl()}/nosql/export`, { params: { connectionId: e.s.id, containerId: e.s.index, format: "ndjson", filter: "city:Paris" }, headers });
    expect((await file.text()).trim().split("\n")).toHaveLength(2);

    await es("POST", `/${e.s.index}/_doc/evil?refresh=true`, { name: "=1+1", city: "@x" });
    const csv = await (await page.request.get(`${apiUrl()}/nosql/export`, { params: { connectionId: e.s.id, containerId: e.s.index, format: "csv" }, headers })).text();
    expect(csv).toContain("'=1+1");
    expect(csv).toContain("'@x");

    const res = await page.request.post(`${apiUrl()}/nosql/import`, {
      data: { connectionId: e.s.id, containerId: e.s.index, format: "ndjson", confirmed: true, data: '{"_id":"ok","age":1}\n{"_id":"bad","age":"not a number"}\n' },
      headers,
    });
    expect(res.ok()).toBeFalsy();
    const { message } = await res.json();
    expect(message).toContain("bad");
    expect(message).toMatch(/age/);
  });

  test("delete by query removes only the matches", async ({ page }) => {
    const preview = await j(await page.request.get(`${apiUrl()}/nosql/bulk-delete/preview`, { params: { connectionId: e.s.id, containerId: e.s.index, pattern: "city:Paris" }, headers }));
    expect(preview.count).toBe(2);
    const wrong = await page.request.post(`${apiUrl()}/nosql/bulk-delete`, { data: { connectionId: e.s.id, containerId: e.s.index, pattern: "city:Paris", confirmName: "nope" }, headers });
    expect(wrong.status()).toBe(400);
    const run = await page.request.post(`${apiUrl()}/nosql/bulk-delete`, { data: { connectionId: e.s.id, containerId: e.s.index, pattern: "city:Paris", confirmName: e.s.name }, headers });
    expect(run.ok(), await run.text()).toBeTruthy();
    await expect.poll(async () => (await es("GET", `/${e.s.index}/_count`)).body.count, { timeout: 20000 }).toBe(1);
  });

  test("a list longer than ten thousand has a capped total", async ({ page }) => {
    for (let part = 0; part < 3; part++) {
      await bulk(e.s.index, Array.from({ length: 4000 }, (_, i) => ({ _id: `${part}-${i}`, city: "Many" })));
    }
    const p = (await j(await e.api(page).browse({ limit: 5 }))) as BrowsePage;
    expect(p).toMatchObject({ total: 10000, totalCapped: true });
    const exact = await j(await page.request.get(`${apiUrl()}/nosql/bulk-delete/preview`, { params: { connectionId: e.s.id, containerId: e.s.index, pattern: "*" }, headers }));
    expect(exact.count).toBe(12003);
  });
});
