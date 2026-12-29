import { createTableSql } from "./ddl";
import { expect, test } from "@playwright/test";
import { getDbConfig, type DbEngine } from "../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../fixtures/uniqueSuffix";
import { ConnectionPage } from "../pages";
import { ensureSqliteDbFile, removeSqliteDbFile } from "./objectFormSqliteLifecycle";
import { withConnectionCleanup } from "./safeCleanup";

type Rows = Array<Record<string, unknown>>;

/** {{filters}} in report SQL on a real server: typed values, injection stays text, field filters and ranges. */
export function defineReportFilterTests(engine: DbEngine): void {
  test.describe(`Report filters ${engine}`, () => {
    test("typed filters run, and a value never becomes SQL", async ({ page }, testInfo) => {
      test.setTimeout(120_000);
      const suffix = uniqueTestSuffix(testInfo).replace(/[^a-z0-9_]/gi, "_");
      const connectionName = `filters-${suffix}`;
      const table = `e2e_f_${suffix}`;
      const dbPath = `/tmp/dbo-e2e-filters-${suffix}.db`;
      if (engine === "sqlite") ensureSqliteDbFile(dbPath);
      // A backslash typed into SQL means different things per engine, so it is built from its character code.
      const backslashNote = { postgresql: "'back' || chr(92) || 'slash'", mysql: "CONCAT('back', CHAR(92), 'slash')", mssql: "'back' + CHAR(92) + 'slash'", clickhouse: "concat('back', char(92), 'slash')", sqlite: "'back' || char(92) || 'slash'" }[engine];

      await withConnectionCleanup(page, connectionName, async () => {
        const connectionPage = new ConnectionPage(page);
        await connectionPage.goto();
        await connectionPage.waitForReady();
        await connectionPage.setupConnection(getDbConfig(engine, connectionName, dbPath));

        const connections = (await (await page.request.get("/api/connections")).json()) as {
          data: Array<{ id: number; name: string }>;
        };
        const connectionId = connections.data.find((item) => item.name === connectionName)?.id as number;
        const raw = (query: string) => page.request.post("/api/query/raw", { data: { connectionId, query, backgroundAfterSeconds: 0 } });
        const question = async (sql: string, params: Record<string, string> = {}): Promise<number> =>
          (
            (await (
              await page.request.post("/api/questions", {
                data: { connectionId, name: `q-${Math.random()}`, sql, chart: { type: "table", y: [] }, params },
              })
            ).json()) as { data: { id: number } }
          ).data.id;
        const run = async (id: number, params?: Record<string, string>): Promise<{ status: number; rows: Rows }> => {
          const answer = await page.request.post(`/api/questions/${id}/run`, { data: { params } });
          const body = (await answer.json()) as { data?: { rows?: Rows } };

          return { status: answer.status(), rows: body.data?.rows ?? [] };
        };

        try {
          await raw(createTableSql(engine, table, ["region VARCHAR(20)", "amount INTEGER", "note VARCHAR(40)"]));
          await raw(`INSERT INTO ${table} VALUES ('east', 10, 'plain'), ('west', 20, 'it''s'), ('east', 500, ${backslashNote})`);

          await test.step("A number and a text filter", async () => {
            const id = await question(`SELECT count(*) AS n FROM ${table} WHERE amount > {{min:number}} AND region = {{region}}`);
            const answer = await run(id, { min: "5", region: "east" });
            expect(answer.status).toBe(200);
            expect(Number(answer.rows[0].n)).toBe(2);
          });

          await test.step("A filter used on its own, with a number or text, returns the value", async () => {
            for (const value of ["5", "hello"]) {
              const answer = await run(await question("SELECT {{x}} AS v"), { x: value });
              expect(answer.status, value).toBe(200);
              expect(String(answer.rows[0]?.v), value).toBe(value);
            }
          });

          await test.step("A value that tries to be SQL stays a value", async () => {
            const id = await question(`SELECT count(*) AS n FROM ${table} WHERE region = {{region}}`);
            for (const attack of [`east' OR '1'='1`, `east'; DROP TABLE ${table}; --`, `\\' OR 1=1 --`]) {
              const answer = await run(id, { region: attack });
              expect(answer.status, attack).toBe(200);
              expect(Number(answer.rows[0].n), attack).toBe(0);
            }
            // The table is still there.
            expect(Number((await run(await question(`SELECT count(*) AS n FROM ${table}`))).rows[0].n)).toBe(3);
          });

          await test.step("Quotes and backslashes in a value match the stored text", async () => {
            const id = await question(`SELECT count(*) AS n FROM ${table} WHERE note = {{note}}`);
            expect(Number((await run(id, { note: "it's" })).rows[0].n)).toBe(1);
            expect(Number((await run(id, { note: "back\\slash" })).rows[0].n)).toBe(1);
          });

          await test.step("A range and a field filter that may be left empty", async () => {
            const id = await question(
              `SELECT count(*) AS n FROM ${table} WHERE {{region:field=${table}.region}} AND amount BETWEEN {{amount:range}}`,
            );
            expect(Number((await run(id, { amount: "0..100" })).rows[0].n)).toBe(2);
            expect(Number((await run(id, { amount: "0..100", region: "east" })).rows[0].n)).toBe(1);
          });

          await test.step("Multiple values use separate bindings, including punctuation and attempted SQL", async () => {
            const id = await question(
              `SELECT count(*) AS n FROM ${table} WHERE amount BETWEEN {{span:range}} AND {{regions:field=${table}.region}}`,
            );
            const match = async (values: string[]) => run(id, { span: "0..1000", regions: "@in:" + JSON.stringify(values) });
            expect(Number((await match(["east","west"])).rows[0].n)).toBe(3);
            expect(Number((await match(["west","' OR 1=1 --","a,b"])).rows[0].n)).toBe(1);
            expect((await run(id,{span:"0..1000",regions:"@in:[1]"})).status).toBe(400);
          });

          await test.step("Calendar bounds use the server date and preserve a custom span", async () => {
            const now=new Date();
            const day=(date:Date)=>date.toISOString().slice(0,10);
            const year=now.getUTCFullYear();
            const month=now.getUTCMonth();
            const quarter=Math.floor(month/3)*3;
            const first=(m:number,d:number)=>new Date(Date.UTC(year,m,d));
            const id=await question("SELECT CASE WHEN {{day:date}} BETWEEN {{window:range}} THEN 1 ELSE 0 END AS included");
            for(const [preset,low,high] of [
              ["@last7",first(month,now.getUTCDate()-6),now],
              ["@last30",first(month,now.getUTCDate()-29),now],
              ["@month",first(month,1),first(month+1,0)],
              ["@quarter",first(quarter-3,1),first(quarter,0)],
              ["2020-02-28..2020-02-29",new Date("2020-02-28"),new Date("2020-02-29")],
            ] as const){
              for(const date of [low,high,new Date(low.getTime()-86400000),new Date(high.getTime()+86400000)]){
                const result=await run(id,{day:day(date),window:preset});
                expect(result.status, preset).toBe(200);
                expect(Number(result.rows[0].included),preset).toBe(date===low || date===high?1:0);
              }
            }
            expect((await run(id,{day:day(now),window:"@invalid"})).status).toBe(400);
          });

          await test.step("A date range keeps the whole last day on columns with a time", async () => {
            const today = new Date().toISOString().slice(0, 10);
            const moments = { postgresql: ["TIMESTAMP", "TIMESTAMPTZ", "DATE"], mysql: ["DATETIME", "DATETIME(6)", "DATE"], mssql: ["DATETIME", "DATETIME2", "DATE"], clickhouse: ["DateTime", "DateTime64(3)", "Date"], sqlite: ["TEXT"] }[engine];
            for (const [index, type] of moments.entries()) {
              const events = `${table}_t${index}`;
              const day = (date: string, time: string) => `'${date}${type.toUpperCase() === "DATE" ? "" : ` ${time}`}'`;
              try {
                await raw(createTableSql(engine, events, [`happened ${type}`]));
                await raw(`INSERT INTO ${events} VALUES (${day(today, "00:00:00")}), (${day(today, "18:30:00")}), (${day("2020-01-31", "23:59:59")}), (${day("2020-02-01", "00:00:00")})`);
                const id = await question(`SELECT count(*) AS n FROM ${events} WHERE happened BETWEEN {{when:range}}`);
                for (const window of ["@last7", `${today}..${today}`, "2020-01-31..2020-02-01"]) {
                  const answer = await run(id, { when: window });
                  expect(answer.status, `${type} ${window}`).toBe(200);
                  expect(Number(answer.rows[0].n), `${type} ${window}`).toBe(2);
                }
                expect(Number((await run(id, { when: "2020-01-01..2020-01-31" })).rows[0].n), type).toBe(1);
              } finally {
                await raw(`DROP TABLE IF EXISTS ${events}`);
              }
            }
          });

          await test.step("A date and a true/false filter", async () => {
            const date = await question(`SELECT {{d:date}} AS d`);
            expect(String((await run(date, { d: "2026-01-31" })).rows[0].d)).toContain("2026-01-31");
            const flag = await question(`SELECT CASE WHEN {{b:boolean}}${engine === "mssql" ? " = 1" : ""} THEN 1 ELSE 0 END AS flag`);
            expect(Number((await run(flag, { b: "true" })).rows[0].flag)).toBe(1);
            expect(Number((await run(flag, { b: "false" })).rows[0].flag)).toBe(0);
          });

          await test.step("Wrong types and missing values are refused before the database sees them", async () => {
            const num = await question(`SELECT {{n:number}} AS n`);
            expect((await run(num, { n: "7 OR 1=1" })).status).toBe(400);
            expect((await run(num, {})).status).toBe(400);
          });
        } finally {
          await raw(`DROP TABLE IF EXISTS ${table}`);
          if (engine === "sqlite") removeSqliteDbFile(dbPath);
        }
      });
    });
  });
}
