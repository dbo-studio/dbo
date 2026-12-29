import { expect, test, type Page } from "@playwright/test";
import { clearActiveAiProfile } from "../../helpers/aiSetup";
import { applyChangeset, applyUndo, previewWrites } from "../../helpers/changeset";
import { FakeLlm, pointProviderAtFakeLlm } from "../../helpers/fakeLlm";
import { es, readLines, useElastic } from "./_case";

type Rows = { columns: { name: string; type: string }[]; rows: Record<string, unknown>[] };

/** The assistant and reports on a search cluster: reads, refusals, proposed writes and safe filters. */
test.describe("Elasticsearch assistant and reports", () => {
  const e = useElastic("ai");
  let llm: FakeLlm;

  test.beforeEach(async ({ page }) => {
    llm = new FakeLlm();
    const url = await llm.start();
    await clearActiveAiProfile(page);
    await pointProviderAtFakeLlm(page, url);
  });

  test.afterEach(async () => {
    await llm.stop();
  });

  const call = async (page: Page, name: string, args: Record<string, unknown>, mode = "ask") => {
    llm.script = { name, args };
    const res = await page.request.post("/api/ai/chat/stream", { data: { connectionId: e.s.id, message: "look", mode } });
    expect(res.status()).toBe(200);
    const step = readLines(await res.text()).find((l) => l.label === name && l.type !== "tool_start");
    expect(step, `${name} ran`).toBeDefined();
    return step!;
  };
  const search = (body: object): string => `POST /${e.s.index}/_search\n${JSON.stringify(body)}`;

  test("reads the mapping and runs a read-only search; writes are refused", async ({ page }) => {
    const mapping = await call(page, "describe_container", { container: e.s.index });
    expect(mapping.type, mapping.content).toBe("tool_result");
    expect(mapping.content).toContain("name.keyword");

    // The model hears of the index but not of MongoDB-only tools or the cluster's own indices.
    expect(llm.offeredTools.at(-1)).not.toContain("aggregate");
    expect(llm.offeredTools.at(-1)).toContain("run_command");
    const prompt = llm.systemPrompts.at(-1) ?? "";
    expect(prompt).toContain(e.s.index);
    expect(prompt).not.toMatch(/^- \./m);

    const found = await call(page, "run_command", { command: search({ query: { term: { city: "Rome" } } }) });
    expect(found.content).toContain("Bob Stone");
    expect((await call(page, "browse_container", { container: e.s.index, filter: "age:>35" })).content).toContain("Bob Stone");
    expect((await call(page, "get_item", { container: e.s.index, item: "1" })).content).toContain("Alice");

    for (const command of [`DELETE /${e.s.index}`, `POST /${e.s.index}/_doc\n{"a":1}`, `GET /\n\nDELETE /${e.s.index}/_doc/1`]) {
      expect((await call(page, "run_command", { command })).type, command).toBe("tool_error");
    }
    expect((await call(page, "aggregate", { container: e.s.index, pipeline: "[]" })).type).toBe("tool_error");
    expect((await es("GET", `/${e.s.index}/_count`)).body.count).toBe(3);
  });

  test("a proposed delete waits for review, goes through Safe Mode, and is undone", async ({ page }) => {
    const change = await previewWrites(page, llm, e.s.id, [`DELETE /${e.s.index}/_doc/1?refresh=true`]);
    expect(change.changeset.ops[0]).toMatchObject({ affectedRows: 1, status: "pending" });
    expect((await es("GET", `/${e.s.index}/_doc/1`)).status).toBe(200);

    await e.setMode(page, "alert_write");
    expect((await applyChangeset(page, change)).status()).toBe(403);
    expect((await es("GET", `/${e.s.index}/_doc/1`)).status).toBe(200);
    expect((await applyChangeset(page, change, true)).status()).toBe(200);
    expect((await es("GET", `/${e.s.index}/_doc/1`)).status).toBe(404);

    await e.setMode(page, "silent");
    await applyUndo(page, change);
    expect((await es("GET", `/${e.s.index}/_doc/1`)).body._source.name).toBe("Alice Smith");

    // Wiping everything cannot even be proposed.
    expect((await call(page, "preview_write", { statements: ["DELETE /_all"] }, "agent")).type).toBe("tool_error");
  });

  test("the data write level lets documents change but not indices", async ({ page }) => {
    const structure = await previewWrites(page, llm, e.s.id, [`PUT /${e.s.index}/_mapping\n{"properties":{"x":{"type":"keyword"}}}`]);
    const data = await previewWrites(page, llm, e.s.id, [`POST /${e.s.index}/_update/1?refresh=true\n{"doc":{"age":31}}`]);
    expect((await page.request.patch(`/api/connections/${e.s.id}`, { data: { agentTier: "data_write" } })).status()).toBe(200);
    expect((await applyChangeset(page, structure, true)).status()).toBe(403);
    expect((await applyChangeset(page, data, true)).status()).toBe(200);
    expect((await es("GET", `/${e.s.index}/_doc/1`)).body._source.age).toBe(31);
    expect((await es("GET", `/${e.s.index}/_mapping`)).body[e.s.index].mappings.properties.x).toBeUndefined();
  });

  test("aggregations, hits and _cat become chart rows", async ({ page }) => {
    const rows = async (command: string): Promise<Rows> => JSON.parse((await call(page, "show_chart", { title: "t", type: "table", command })).content ?? "{}");
    const nested = await rows(search({ size: 0, aggs: { city: { terms: { field: "city", order: { _key: "asc" } }, aggs: { month: { date_histogram: { field: "joined", calendar_interval: "year", format: "yyyy" }, aggs: { age: { avg: { field: "age" } } } } } } } }));
    expect(nested.rows[0]).toMatchObject({ city: "Paris", month: "2024", age: expect.any(Number) });
    expect(nested.columns.find((c) => c.name === "age")?.type).toBe("number");

    const filtered = await rows(search({ size: 0, aggs: { old: { filter: { range: { age: { gte: 41 } } }, aggs: { age: { max: { field: "age" } } } } } }));
    expect(filtered.rows).toEqual([{ old: expect.any(Number), "old.age": expect.any(Number) }]);

    const hits = await rows(search({ sort: ["age"], size: 1 }));
    expect(hits.rows).toEqual([{ _id: "1", name: "Alice Smith", city: "Paris", age: 30, joined: "2024-01-05" }]);

    const cat = await rows(`GET /_cat/indices/${e.s.index}?h=index,docs.count`);
    expect(cat.rows).toEqual([{ index: e.s.index, "docs.count": 3 }]);
    expect((await call(page, "show_chart", { title: "t", type: "table", command: "GET /no-such-index/_search" })).type).toBe("tool_error");
  });

  test("a report's filters are escaped where they stand and never add a request", async ({ page }) => {
    const run = async (command: string, params: Record<string, string>) => {
      const res = await page.request.post("/api/questions/preview", { data: { connectionId: e.s.id, sql: JSON.stringify({ command }), params } });
      return { status: res.status(), rows: ((await res.json()) as { data?: Rows }).data?.rows ?? [] };
    };
    const byCity = `POST /${e.s.index}/_search\n{"query":{"bool":{"filter":[{"term":{"city":"{{city}}"}},{"range":{"age":{"gte":{{min:number}}}}}]}}}`;
    expect((await run(byCity, { city: "Rome", min: "1" })).rows).toHaveLength(1);
    expect((await run(byCity, { city: "Paris", min: "100" })).rows).toHaveLength(0);
    for (const city of ['x"}},{"match_all":{}},{"term":{"city":"Rome', "Rome\n\nGET /_cat/indices", "a \\ b"]) {
      expect(await run(byCity, { city, min: "1" }), city).toEqual({ status: 200, rows: [] });
    }
    expect((await run(byCity, { city: "Rome", min: "1}}" })).status).toBe(400);

    // In the path a value is one name, so it cannot reach another API or index list.
    expect((await run("GET /{{index}}/_count", { index: e.s.index })).rows).toMatchObject([{ count: 3 }]);
    expect((await run("GET /{{index}}/_count", { index: "_cat/indices?x=" })).status).not.toBe(200);
    expect((await run(`GET /${e.s.index}/_count?q=city:{{city}}`, { city: "Rome&x=1" })).rows).toMatchObject([{ count: 0 }]);
  });
});
