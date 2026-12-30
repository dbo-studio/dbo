import { expect, type Page, test } from "@playwright/test";
import { type DbEngine, getDbConfig } from "../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../fixtures/uniqueSuffix";
import { ConnectionPage, SqlEditorPage } from "../pages";
import { ensureSqliteDbFile, removeSqliteDbFile } from "./objectFormSqliteLifecycle";
import { withConnectionCleanup } from "./safeCleanup";

const ROWS = 20_000;

type Expected = {
  /** SQL that fills a table with `ROWS` numbers n: its id and a value that few rows share. */
  fill: (table: string) => string;
  /** The step that reads the whole table. */
  scan: RegExp;
  /** The database can run the query to measure its plan. */
  measures: boolean;
  /** The advice on a filter without an index, and the index it drafts. */
  advice?: { title: (table: string) => RegExp; draft: (table: string) => RegExp };
};

const SERIES = "WITH RECURSIVE g(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM g WHERE i < 199)";

export const PLAN_ENGINES: Record<DbEngine, Expected> = {
  postgresql: {
    fill: (table) => `INSERT INTO ${table} SELECT n, n % 5000 FROM generate_series(1, ${ROWS}) n`,
    scan: /Seq Scan/,
    measures: true,
    advice: {
      title: (table) => new RegExp(`All of ${table} is read`),
      draft: (table) => new RegExp(`CREATE INDEX idx_${table}_code ON ${table} \\(code\\);`),
    },
  },
  mysql: {
    fill: (table) => `INSERT INTO ${table} ${SERIES} SELECT a.i * 200 + b.i, (a.i * 200 + b.i) % 5000 FROM g a, g b WHERE a.i < 100`,
    scan: /Table scan/,
    measures: true,
    advice: {
      title: (table) => new RegExp(`All of ${table} is read`),
      draft: (table) => new RegExp(`CREATE INDEX idx_${table}_code ON ${table} \\(code\\);`),
    },
  },
  sqlite: {
    fill: (table) => `INSERT INTO ${table} ${SERIES} SELECT a.i * 200 + b.i, (a.i * 200 + b.i) % 5000 FROM g a, g b WHERE a.i < 100`,
    scan: /^Scan/,
    measures: false,
  },
  mssql: {
    fill: (table) =>
      `INSERT INTO ${table} SELECT TOP ${ROWS} n, n % 5000 FROM (SELECT row_number() OVER (ORDER BY (SELECT NULL)) n FROM sys.all_objects a CROSS JOIN sys.all_objects b) s`,
    scan: /Table Scan/,
    measures: true,
    advice: {
      // SQL Server itself suggests an index only for a costlier query, and names it in brackets.
      title: (table) => new RegExp(`(All of |suggests an index on dbo\\.)${table}`),
      draft: (table) => new RegExp(`CREATE INDEX \\[?idx_${table}_code\\]? ON .*${table}\\]? \\(\\[?code\\]?\\)`),
    },
  },
  clickhouse: {
    fill: (table) => `INSERT INTO ${table} SELECT number, number % 5000 FROM numbers(${ROWS})`,
    scan: /Read MergeTree/,
    measures: false,
  },
};

type PlanTest = { page: Page; editor: SqlEditorPage; table: string; connectionName: string };

/** Runs `body` in an open editor with a table of `ROWS` rows: `id`, and `code`, which has no index. */
export async function withPlanTable(
  page: Page,
  engine: DbEngine,
  suffix: string,
  body: (context: PlanTest) => Promise<void>,
): Promise<void> {
  const connectionName = `query-plan-${engine}-${suffix}`;
  const dbPath = `/tmp/dbo-e2e-query-plan-${suffix}.db`;
  const table = `e2e_plan_${suffix.replace(/\W/g, "_")}`;
  const editor = new SqlEditorPage(page);
  await withConnectionCleanup(page, connectionName, async () => {
    try {
      if (engine === "sqlite") ensureSqliteDbFile(dbPath);
      const connectionPage = new ConnectionPage(page);
      await connectionPage.goto();
      await connectionPage.waitForReady();
      const config = getDbConfig(engine, connectionName, dbPath);
      await connectionPage.setupConnection(engine === "mssql" ? { ...config, database: "tempdb" } : config);
      await editor.open();
      const storage = engine === "clickhouse" ? " ENGINE = MergeTree ORDER BY id" : "";
      for (const sql of [`CREATE TABLE ${table} (id int, code int)${storage}`, PLAN_ENGINES[engine].fill(table)]) {
        await editor.typeQuery(sql);
        await editor.runQuery();
        await expect(page.getByTestId("query-error")).toHaveCount(0);
      }
      await body({ page, editor, table, connectionName });
    } finally {
      if (engine === "sqlite") {
        removeSqliteDbFile(dbPath);
      } else {
        await editor.typeQuery(`DROP TABLE ${table}`).catch(() => undefined);
        await editor.runQuery().catch(() => undefined);
      }
    }
  });
}

/** A plan is drawn from the statement at the cursor, measured on request, and comes with advice. */
export function defineQueryPlanTests(engine: DbEngine): void {
  const { scan, measures, advice } = PLAN_ENGINES[engine];

  test.describe(`Query plan ${engine}`, () => {
    test("explain draws the plan, measures it and advises", async ({ page }, testInfo) => {
      await withPlanTable(page, engine, uniqueTestSuffix(testInfo), async ({ editor, table }) => {
        const plan = page.getByTestId("query-plan");
        const select = `SELECT id FROM ${table} WHERE code = 7`;

        await test.step("Explain takes the statement at the cursor and does not run it", async () => {
          await editor.typeQuery(`SELECT 1;\n${select};\nSELECT 2`);
          await editor.select(select);
          const asked = page.waitForRequest("**/api/query/explain");
          await page.getByTestId("query-explain").click();
          expect((await asked).postDataJSON()).toMatchObject({ query: select, analyze: false });
          await expect(plan.getByTestId("plan-graph").getByText(scan).first()).toBeVisible();
          await expect(plan.getByTestId("plan-summary")).toContainText("Estimated, not run");
        });

        await test.step("The steps list and the raw plan show the same plan", async () => {
          await plan.getByTestId("plan-view-table").click();
          await expect(plan.getByTestId("plan-table").getByText(scan).first()).toBeVisible();
          await plan.getByTestId("plan-view-raw").click();
          await expect(plan.getByTestId("plan-raw").locator(".view-line").first()).toBeVisible();
          await plan.getByTestId("plan-view-graph").click();
        });

        if (measures) {
          await test.step("Measure runs the query for real numbers", async () => {
            await plan.getByTestId("plan-analyze").click();
            await expect(plan.getByTestId("plan-summary")).toContainText("Measured");
            await plan.getByTestId("plan-view-table").click();
            await expect(plan.getByTestId("plan-table")).toContainText("Rows returned");
          });
        } else {
          await expect(plan.getByTestId("plan-analyze")).toHaveCount(0);
        }

        if (advice) {
          await test.step("The missing index is advised, and its SQL opens in a new tab", async () => {
            const tip = plan.getByTestId("plan-tip").filter({ hasText: advice.title(table) });
            await expect(tip).toHaveCount(1);
            await tip.getByRole("button", { name: "Open SQL in a new tab" }).click();
            await expect.poll(() => editor.getMonacoValue()).toMatch(advice.draft(table));
            await editor.runQuery();
            await expect(page.getByTestId("query-error")).toHaveCount(0);
            await editor.typeQuery(select);
            await page.getByTestId("query-explain").click();
            await expect(plan.getByTestId("plan-graph").getByText(new RegExp(`idx_${table}_code`)).first()).toBeVisible();
            await expect(plan.getByTestId("plan-tip")).toHaveCount(0);
          });
        }

        await test.step("The plan of a DELETE does not delete", async () => {
          if (engine === "clickhouse") return;
          await editor.typeQuery(`DELETE FROM ${table} WHERE id > 5`);
          await page.getByTestId("query-explain").click();
          await expect(plan).toBeVisible();
          await expect(plan.getByTestId("plan-analyze")).toHaveCount(0);
          const answered = page.waitForResponse("**/api/query/raw");
          await editor.typeQuery(`SELECT count(*) AS total FROM ${table}`);
          await editor.clickRun();
          expect(Number((await (await answered).json()).data.data[0].total)).toBe(ROWS);
          await expect(plan).toHaveCount(0);
        });

        await test.step("A wrong statement shows the database's message", async () => {
          await editor.typeQuery("SELECT * FROM no_such_table");
          await page.getByTestId("query-explain").click();
          await expect(page.getByTestId("query-error")).toContainText("no_such_table");
          await page.getByTestId("plan-close").click();
          await expect(page.getByTestId("query-error")).toHaveCount(0);
        });
      });
    });
  });
}
