import { expect, test } from "@playwright/test";
import { parseQuery } from "../../../frontend/src/core/search/grammar";
import {
  buildIndex,
  queryIndex,
} from "../../../frontend/src/core/search/matcher";

/** The pure half of Search Everywhere: grammar, ranking and the speed budget. No browser. */
test.describe("Search Everywhere matcher", () => {
  const index = (names: string[], schema = "public") =>
    buildIndex({
      kinds: ["table"],
      ids: [""],
      paths: [[schema]],
      items: names.map((name) => [name, 0, 0]),
    });
  const find = (names: string[], text: string): string[] =>
    queryIndex(index(names), { terms: parseQuery(text).terms }, 10).hits.map(
      (i) => names[i],
    );

  test("grammar", () => {
    expect(parseQuery(" kind:Table @Prod Users ")).toEqual({
      mode: "all",
      terms: ["users"],
      kind: "table",
      connection: "prod",
    });
    expect(parseQuery("> new editor").mode).toBe("actions");
    expect(parseQuery("#report")).toEqual({
      mode: "queries",
      terms: ["report"],
    });
    expect(parseQuery("public.users").terms).toEqual(["public.users"]);
  });

  test("ranking", () => {
    const names = ["user_orders_archive", "purchase_record", "user_orders"];
    expect(find(names, "usrord")[0]).toBe("user_orders");
    expect(find(["orders", "UserOrders"], "uo")).toEqual(["UserOrders"]);
    expect(find(["big_users", "users_old", "users"], "users")).toEqual([
      "users",
      "users_old",
      "big_users",
    ]);
    // A schema may narrow the search, in either spelling.
    expect(find(names, "public.user_orders")[0]).toBe("user_orders");
    expect(find(names, "public orders").length).toBe(2);
    expect(find(names, "sales.orders")).toEqual([]);
    expect(find(names, "public")).toEqual([]);
  });

  test("100k objects stay within budget", () => {
    const names = Array.from({ length: 100_000 }, (_, i) => `table_${i}`);
    names[70_000] = "user_orders";
    let started = performance.now();
    const built = index(names);
    expect(performance.now() - started).toBeLessThan(1500);

    for (const term of ["usrord", "t", "table_999"]) {
      started = performance.now();
      const { hits } = queryIndex(built, { terms: [term] }, 50);
      expect(performance.now() - started, term).toBeLessThan(150);
      expect(hits.length).toBeGreaterThan(0);
    }
    expect(queryIndex(built, { terms: ["usrord"] }, 1).hits).toEqual([70_000]);
  });
});
