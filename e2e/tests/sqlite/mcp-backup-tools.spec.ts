import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { getDbConfig } from "../../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import { McpClient, disableMcp, enableMcp } from "../../helpers/mcpClient";
import {
  ensureSqliteDbFile,
  removeSqliteDbFile,
} from "../../helpers/objectFormSqliteLifecycle";
import { withConnectionCleanup } from "../../helpers/safeCleanup";
import { ConnectionPage } from "../../pages";

const connectionId = async (page: Page, name: string): Promise<number> => {
  const connections = (await (
    await page.request.get("/api/connections")
  ).json()) as {
    data: Array<{ id: number; name: string }>;
  };
  return connections.data.find((item) => item.name === name)?.id as number;
};

const tableCount = async (
  page: Page,
  id: number,
  table: string,
): Promise<string> =>
  JSON.stringify(
    await (
      await page.request.post("/api/query/raw", {
        data: {
          connectionId: id,
          query: `SELECT COUNT(*) AS n FROM sqlite_master WHERE name = '${table}'`,
        },
      })
    ).json(),
  );

const waitForJob = async (mcp: McpClient, jobId: number): Promise<void> => {
  await expect
    .poll(
      async () => {
        const status = await mcp.callTool("job_status", { job_id: jobId });
        return (JSON.parse(status.text) as { status: string }).status;
      },
      { timeout: 60000 },
    )
    .toBe("completed");
};

const setTier = async (
  request: APIRequestContext,
  id: number,
  agentTier: string,
): Promise<void> => {
  const res = await request.patch(`/api/connections/${id}`, {
    data: { agentTier },
  });
  expect(res.ok(), await res.text()).toBeTruthy();
};

/** External agents back up, restore and copy over MCP; an overwrite needs the name the user typed in their client. */
test.describe("MCP backup tools", () => {
  test("copy needs the typed target name and the agent level; backups run as jobs", async ({
    page,
  }, testInfo) => {
    test.setTimeout(150_000);
    const suffix = uniqueTestSuffix(testInfo)
      .replace(/[^a-z0-9_]/gi, "_")
      .toLowerCase();
    const sourceName = `mcp-copy-src-${suffix}`;
    const targetName = `mcp-copy-dst-${suffix}`;
    const table = `orders_${suffix}`;
    const sourcePath = `/tmp/dbo-e2e-mcp-copy-src-${suffix}.db`;
    const targetPath = `/tmp/dbo-e2e-mcp-copy-dst-${suffix}.db`;
    ensureSqliteDbFile(sourcePath);
    ensureSqliteDbFile(targetPath);

    try {
      await withConnectionCleanup(page, targetName, async () => {
        await withConnectionCleanup(page, sourceName, async () => {
          const connectionPage = new ConnectionPage(page);
          await connectionPage.goto();
          await connectionPage.waitForReady();
          await connectionPage.setupConnection(
            getDbConfig("sqlite", targetName, targetPath),
          );
          await connectionPage.setupConnection(
            getDbConfig("sqlite", sourceName, sourcePath),
          );
          const sourceId = await connectionId(page, sourceName);
          const targetId = await connectionId(page, targetName);
          await page.request.post("/api/query/raw", {
            data: {
              connectionId: sourceId,
              query: `CREATE TABLE ${table} (id INTEGER PRIMARY KEY)`,
            },
          });

          const token = await enableMcp(page.request);
          const mcp = new McpClient(token);
          await mcp.initialize();
          const asked = new McpClient(token, targetName);
          await asked.initialize();
          const copy = {
            source_connection_id: sourceId,
            target_connection_id: targetId,
          };

          await test.step("The backup tools are listed with their hints", async () => {
            const tools = await mcp.listTools();
            const byName = new Map(tools.map((tool) => [tool.name, tool]));
            for (const name of [
              "list_backups",
              "create_backup",
              "job_status",
              "restore_backup",
              "copy_database",
            ]) {
              expect(byName.has(name), name).toBeTruthy();
            }
            expect(
              byName.get("copy_database")?.annotations?.destructiveHint,
            ).toBe(true);
            expect(
              byName.get("restore_backup")?.annotations?.destructiveHint,
            ).toBe(true);
            expect(byName.get("list_backups")?.annotations?.readOnlyHint).toBe(
              true,
            );
          });

          await test.step("A client that cannot ask its user copies nothing, whatever the model passes", async () => {
            const tools = await mcp.listTools();
            for (const name of ["restore_backup", "copy_database"]) {
              const tool = tools.find((item) => item.name === name);
              expect(JSON.stringify(tool)).not.toContain("confirm_name");
            }
            const plain = await mcp.callTool("copy_database", copy);
            expect(plain.isError).toBe(true);
            expect(plain.text).toContain("cannot ask the user");
            await mcp
              .callTool("copy_database", { ...copy, confirm_name: targetName })
              .then(
                (result) => expect(result.isError).toBe(true),
                () => undefined, // refused as an unknown argument
              );
            expect(await tableCount(page, targetId, table)).toContain('"n":0');
          });

          await test.step("A wrong name typed by the user copies nothing", async () => {
            const wrong = new McpClient(token, "something else");
            await wrong.initialize();
            const result = await wrong.callTool("copy_database", copy);
            expect(result.isError).toBe(true);
            expect(result.text).toContain("did not match");
            expect(await tableCount(page, targetId, table)).toContain('"n":0');
          });

          await test.step("A read-only target refuses the copy", async () => {
            await setTier(page.request, targetId, "read_only");
            const result = await asked.callTool("copy_database", copy);
            expect(result.isError).toBe(true);
            expect(result.text).toContain("agent level");
            await setTier(page.request, targetId, "schema_change");
          });

          await test.step("With the name typed by the user the copy runs", async () => {
            const result = await asked.callTool("copy_database", copy);
            expect(result.isError, result.text).toBe(false);
            const jobs = JSON.parse(result.text) as {
              backup_job_id: number;
              job_id: number;
            };
            await waitForJob(mcp, jobs.backup_job_id);
            await waitForJob(mcp, jobs.job_id);
            expect(await tableCount(page, targetId, table)).toContain('"n":1');
          });

          await test.step("A backup runs as a job and is listed", async () => {
            const result = await mcp.callTool("create_backup", {
              connection_id: sourceId,
              note: `mcp ${suffix}`,
            });
            expect(result.isError, result.text).toBe(false);
            await waitForJob(
              mcp,
              (JSON.parse(result.text) as { job_id: number }).job_id,
            );
            const listed = await mcp.callTool("list_backups", {
              connection_id: sourceId,
            });
            expect(listed.text).toContain(`mcp ${suffix}`);
          });
        });
      });
    } finally {
      await disableMcp(page.request);
      removeSqliteDbFile(sourcePath);
      removeSqliteDbFile(targetPath);
    }
  });
});
