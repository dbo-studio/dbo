import { expect, test } from "@playwright/test";
import { type DbEngine, getDbConfig } from "../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../fixtures/uniqueSuffix";
import { ConnectionPage, SqlEditorPage } from "../pages";
import { ensureSqliteDbFile, removeSqliteDbFile } from "./objectFormSqliteLifecycle";
import { withConnectionCleanup } from "./safeCleanup";

type Script = { name: string; sql: string; answer: Record<string, unknown>[] };

/** A routine whose body holds semicolons and every kind of END, then a statement after it. */
const ROUTINE = "a routine's body is not cut";

const COMMENTS: Script[] = [
  { name: "a comment after the last semicolon is not a statement", sql: "SELECT 1 AS a; -- done; really", answer: [{ a: 1 }] },
  { name: "semicolons in strings and comments do not cut", sql: "SELECT 1 AS a; /* x; y */ SELECT 'x;y' AS b", answer: [{ b: "x;y" }] },
];
const BACKSLASH: Script[] = [
  { name: "an escaped quote does not end a string", sql: "SELECT 'it\\'s; ok' AS a; SELECT 'it\\'s; ok' AS b", answer: [{ b: "it's; ok" }] },
];

const SCRIPTS: Record<DbEngine, Script[]> = {
  postgresql: [
    ...COMMENTS,
    { name: "a backslash is plain text, except in E strings", sql: "SELECT 'c:\\' AS a; SELECT E'it\\'s;' AS b", answer: [{ b: "it's;" }] },
    {
      name: ROUTINE,
      sql: `CREATE FUNCTION NAME(a int) RETURNS int LANGUAGE SQL BEGIN ATOMIC SELECT 1; SELECT CASE WHEN a > 1 THEN 8 ELSE 9 END; END;
CREATE TEMP TABLE NAME_r AS SELECT NAME(2) AS n;
DROP FUNCTION NAME;
SELECT n FROM NAME_r`,
      answer: [{ n: 8 }],
    },
  ],
  mysql: [
    ...COMMENTS,
    ...BACKSLASH,
    {
      name: ROUTINE,
      sql: `CREATE PROCEDURE NAME(a int)
BEGIN
  DECLARE n int DEFAULT 0;
  IF a > 1 THEN SET n = 1; END IF;
  WHILE n < 5 DO SET n = n + 1; END WHILE;
  CASE a WHEN 1 THEN SET n = 7; ELSE SET n = CASE WHEN a > 2 THEN 8 ELSE 9 END; END CASE;
  SELECT n;
END;
SELECT count(*) AS total FROM information_schema.routines WHERE routine_name = 'NAME';
DROP PROCEDURE NAME;
SELECT 1 AS done`,
      answer: [{ done: 1 }],
    },
     { name: "executable comments run", sql: "/*!40101 SET @x = 5 */; SELECT @x AS x", answer: [{ x: 5 }] },
  ],
  sqlite: [
    ...COMMENTS,
    {
      name: ROUTINE,
      sql: `CREATE TABLE NAME (id int, note text);
CREATE TRIGGER NAME_t AFTER INSERT ON NAME BEGIN
  UPDATE NAME SET note = CASE WHEN id > 1 THEN 'big' ELSE 'small' END;
  DELETE FROM NAME WHERE id > 5;
END;
INSERT INTO NAME (id) VALUES (2), (9);
SELECT id, note FROM NAME`,
      answer: [{ id: 2, note: "big" }],
    },
    { name: "a backslash is plain text", sql: "SELECT 'c:\\' AS a; SELECT 2 AS [b;c]", answer: [{ "b;c": 2 }] },
  ],
  mssql: [
    ...COMMENTS,
    { name: "a variable lives through the script", sql: "DECLARE @x int = 5; SET @x = @x + 1; SELECT @x AS x", answer: [{ x: 6 }] },
    {
      name: ROUTINE,
      sql: `CREATE TABLE NAME (id int);
CREATE TRIGGER NAME_t ON NAME AFTER INSERT AS
BEGIN
  BEGIN TRY
    IF 1 = 1 BEGIN DELETE FROM NAME WHERE id = 1; END
    IF 1 = 1 DELETE FROM NAME WHERE id = 2;
  END TRY
  BEGIN CATCH
    THROW;
  END CATCH
END;
INSERT INTO NAME VALUES (1), (2), (3);
SELECT id FROM NAME`,
      answer: [{ id: 3 }],
    },
    {
      name: "the last result is shown",
      sql: "DECLARE @t TABLE (id int); SELECT 1 AS a; INSERT INTO @t VALUES (7); SELECT id FROM @t; UPDATE @t SET id = 9",
      answer: [{ id: 7 }],
    },
  ],
  clickhouse: [...COMMENTS, ...BACKSLASH],
};

/** Scripts are cut into statements the way the engine reads them. */
export function defineSqlScriptTests(engine: DbEngine): void {
  test.describe(`SQL scripts ${engine}`, () => {
    test("scripts are cut where the engine cuts them", async ({ page }, testInfo) => {
      const suffix = uniqueTestSuffix(testInfo);
      const connectionName = `sql-script-${engine}-${suffix}`;
      const dbPath = `/tmp/dbo-e2e-sql-script-${suffix}.db`;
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

          for (const { name, sql, answer } of SCRIPTS[engine]) {
            await test.step(name, async () => {
              await editor.typeQuery(sql.replaceAll("NAME", `e2e_script_${suffix.replace(/\W/g, "_")}`));
              const answered = page.waitForResponse("**/api/query/raw");
              await editor.clickRun();
              const { data } = await (await answered).json();
              expect(data.error).toBeUndefined();
              expect(data.data).toHaveLength(answer.length);
              expect(data.data).toMatchObject(answer);
            });
          }

          await test.step("Explain with the cursor in a last comment takes the statement before it", async () => {
            await editor.typeQuery("SELECT 1 AS a; -- done");
            await editor.focus();
            await page.keyboard.press("End");
            const asked = page.waitForRequest("**/api/query/explain");
            await page.getByTestId("query-explain").click();
            expect((await asked).postDataJSON()).toMatchObject({ query: "SELECT 1 AS a" });
          });

          if (engine !== "mssql") return;
          await test.step("An error in a script with variables marks its own statement", async () => {
            await editor.typeQuery("DECLARE @x int = 0;\nSELECT 1 / @x AS d");
            await editor.clickRun();
            await expect(page.getByTestId("query-error")).toContainText("Divide by zero");
            await expect.poll(async () => (await editor.queryErrorWords()).join(" ")).toContain("SELECT");
            expect((await editor.queryErrorWords()).join(" ")).not.toContain("DECLARE");
          });
        } finally {
          if (engine === "sqlite") removeSqliteDbFile(dbPath);
          if (engine === "mssql") {
            await editor.typeQuery(`DROP TABLE e2e_script_${suffix.replace(/\W/g, "_")}`).catch(() => undefined);
            await editor.runQuery().catch(() => undefined);
          }
        }
      });
    });
  });
}
