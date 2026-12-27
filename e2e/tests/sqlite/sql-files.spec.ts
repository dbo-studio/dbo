import { expect, test, type Page } from "@playwright/test";
import { getDbConfig } from "../../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import {
  ensureSqliteDbFile,
  removeSqliteDbFile,
} from "../../helpers/objectFormSqliteLifecycle";
import { withConnectionCleanup } from "../../helpers/safeCleanup";
import { ConnectionPage, SqlEditorPage } from "../../pages";

// Exercise the real editor and workspace. Only Tauri's native IPC boundary is replaced.
type Desktop = {
  action: (id: string) => void;
  selected: string[];
  files: Record<string, { text: string; mtimeMs: number; readOnly?: boolean }>;
  destination: string | null;
  writes: string[];
  dirty: boolean;
};
declare global {
  interface Window {
    sqlTest: Desktop;
  }
}

async function mockDesktop(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const callbacks = new Map<number, (event: unknown) => void>();
    const events = new Map<string, Set<number>>();
    let next = 0;
    const desktop: Desktop = {
      selected: [],
      files: {},
      destination: null,
      writes: [],
      dirty: false,
      action: (id) =>
        events.get("menu://action")?.forEach((n) =>
          callbacks.get(n)?.({
            id: n,
            event: "menu://action",
            payload: { id },
          }),
        ),
    };
    window.sqlTest = desktop;
    Object.assign(window, {
      __TAURI_OS_PLUGIN_INTERNALS__: {
        platform: "linux",
        os_type: "linux",
        arch: "x86_64",
      },
      __TAURI_EVENT_PLUGIN_INTERNALS__: {
        unregisterListener: (name: string, id: number) =>
          events.get(name)?.delete(id),
      },
      __TAURI_INTERNALS__: {
        metadata: {
          currentWindow: { label: "main" },
          currentWebview: { label: "main" },
        },
        transformCallback: (callback: (event: unknown) => void) => {
          callbacks.set(++next, callback);
          return next;
        },
        unregisterCallback: (id: number) => callbacks.delete(id),
        invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
          const path = String(args.path);
          const entry = desktop.files[path];
          switch (cmd) {
            case "plugin:app|tauri_version":
            case "plugin:app|version":
              return "2.0.1";
            case "plugin:os|platform":
              return "linux";
            case "plugin:event|listen": {
              const name = String(args.event);
              const ids = events.get(name) ?? new Set<number>();
              ids.add(Number(args.handler));
              events.set(name, ids);
              return args.handler;
            }
            case "plugin:event|unlisten":
              events.get(String(args.event))?.delete(Number(args.eventId));
              return;
            case "sql_dirty":
              desktop.dirty = Boolean(args.dirty);
              // Outlives the page, like the flag in the native process.
              sessionStorage.setItem("mock-dirty", String(desktop.dirty));
              return;
            case "sql_recovery":
              if (args.drafts)
                localStorage.setItem(
                  "mock-drafts",
                  JSON.stringify(args.drafts),
                );
              return JSON.parse(localStorage.getItem("mock-drafts") ?? "[]");
            case "get_backend_host":
              return location.origin + "/api";
            case "take_pending_open_files":
            case "recent_sql_files":
              return [];
            case "choose_sql_files":
              return desktop.selected;
            case "choose_sql_destination":
              return desktop.destination;
            case "stat_sql_file":
            case "read_sql_file":
              if (!entry) throw "NotFound";
              return {
                path,
                encoding: "utf-8-bom",
                eol: "CRLF",
                readOnly: false,
                ...entry,
              };
            case "write_sql_file":
              if (entry?.readOnly) throw "ReadOnly";
              if (!args.force && entry?.mtimeMs !== args.expectedMtimeMs)
                throw "Changed";
              desktop.writes.push(path);
              desktop.files[path] = {
                text: String(args.text),
                mtimeMs: (entry?.mtimeMs ?? 0) + 1,
              };
              return {
                path,
                mtimeMs: desktop.files[path].mtimeMs,
                readOnly: false,
              };
            default:
              return null;
          }
        },
      },
    });
  });
}
test("SQL files focus the existing tab, track edits and persist bindings", async ({
  page,
}, testInfo) => {
  test.setTimeout(120000);
  await mockDesktop(page);
  const suffix = uniqueTestSuffix(testInfo);
  const connectionName = `sql-files-${suffix}`;
  const dbPath = `/tmp/dbo-e2e-sql-files-${suffix}.db`;

  await withConnectionCleanup(page, connectionName, async () => {
    try {
      const connectionPage = new ConnectionPage(page);
      const sqlEditor = new SqlEditorPage(page);
      ensureSqliteDbFile(dbPath);
      await connectionPage.goto();
      await connectionPage.waitForReady();
      await connectionPage.setupConnection(
        getDbConfig("sqlite", connectionName, dbPath),
      );

      const file = page
        .locator("[data-tab-id]")
        .filter({ hasText: "monthly.sql" });
      await test.step("Open the same file twice through the desktop menu", async () => {
        await page.evaluate(() => {
          window.sqlTest.selected = [
            "/reports/monthly.sql",
            "/reports/monthly.sql",
          ];
          window.sqlTest.files["/reports/monthly.sql"] = {
            mtimeMs: 12,
            text: "SELECT 107;\r\n",
          };
          window.sqlTest.action("openSqlFile");
        });
        await expect(file).toHaveCount(1);
        await expect(file).toHaveAttribute("data-dirty", "false");
        await expect(sqlEditor.editor).toContainText("107");
      });
      await test.step("Only changes to the saved text light the dirty dot", async () => {
        await sqlEditor.typeQuery("SELECT 207;");
        await expect(file).toHaveAttribute("data-dirty", "true");
        await sqlEditor.typeQuery("SELECT 107;\n");
        await expect(file).toHaveAttribute("data-dirty", "false");
      });
      await test.step("A file changed on disk can be overwritten or reloaded", async () => {
        const change = (text: string) =>
          page.evaluate((next) => {
            const entry = window.sqlTest.files["/reports/monthly.sql"];
            window.sqlTest.files["/reports/monthly.sql"] = {
              text: next,
              mtimeMs: entry.mtimeMs + 10,
            };
          }, text);
        const saved = () =>
          page.evaluate(
            () => window.sqlTest.files["/reports/monthly.sql"]?.text,
          );

        await sqlEditor.typeQuery("SELECT 501;");
        await change("SELECT 999;");
        await page.keyboard.press("Control+s");
        await page.getByRole("button", { name: "Overwrite" }).click();
        await expect(file).toHaveAttribute("data-dirty", "false");
        expect(await saved()).toBe("SELECT 501;");

        await sqlEditor.typeQuery("SELECT 502;");
        await change("SELECT 888;");
        await page.keyboard.press("Control+s");
        await page.getByRole("button", { name: "Reload", exact: true }).click();
        await expect(sqlEditor.editor).toContainText("888");
        await expect(file).toHaveAttribute("data-dirty", "false");
        expect(await saved()).toBe("SELECT 888;");
      });
      await test.step("Save As writes a changed or deleted file back to its own path", async () => {
        for (const [query, state] of [
          ["SELECT 503;", "changed"],
          ["SELECT 504;", "deleted"],
        ]) {
          await sqlEditor.typeQuery(query);
          await expect(file).toHaveAttribute("data-dirty", "true");
          await page.evaluate((kind) => {
            const path = "/reports/monthly.sql";
            if (kind === "deleted") delete window.sqlTest.files[path];
            else window.sqlTest.files[path].mtimeMs += 10;
            window.sqlTest.destination = path;
            window.sqlTest.action("saveSqlAs");
          }, state);
          await expect(file).toHaveAttribute("data-dirty", "false");
          expect(
            await page.evaluate(
              () => window.sqlTest.files["/reports/monthly.sql"].text,
            ),
          ).toBe(query);
        }
      });
      await test.step("Save, handle permission failure and rebind a copy", async () => {
        await sqlEditor.typeQuery("SELECT 308;");
        await expect(file).toHaveAttribute("data-dirty", "true");
        await page.keyboard.press("Control+s");
        await expect(file).toHaveAttribute("data-dirty", "false");
        expect(
          await page.evaluate(
            () => window.sqlTest.files["/reports/monthly.sql"].text,
          ),
        ).toBe("SELECT 308;");
        await page.evaluate(() => {
          window.sqlTest.files["/reports/monthly.sql"].readOnly = true;
        });
        await sqlEditor.typeQuery("SELECT 107;");
        await page.evaluate(() => window.sqlTest.action("saveSqlAll"));
        await expect(file).toHaveAttribute("data-dirty", "true");
        await page.evaluate(() => {
          window.sqlTest.destination = "/reports/copy.sql";
        });
        await page.getByRole("button", { name: /Save As/ }).click();
        await expect(
          page.locator("[data-tab-id]").filter({ hasText: "copy.sql" }),
        ).toHaveAttribute("data-dirty", "false");
      });
      await test.step("Reload the desktop and retain the tab binding", async () => {
        await page.reload();
        await connectionPage.waitForReady();
        await expect(
          page.locator("[data-tab-id]").filter({ hasText: "copy.sql" }),
        ).toHaveCount(1);
        await expect(sqlEditor.editor).toContainText("107");
      });
      await test.step("Cancel close and quit, restore a missing cached query and discard", async () => {
        await sqlEditor.typeQuery("SELECT 409;");
        const copy = page
          .locator("[data-tab-id]")
          .filter({ hasText: "copy.sql" });
        await expect(copy).toHaveAttribute("data-dirty", "true");
        for (const id of ["closeTab", "quitSql"]) {
          await page.evaluate((action) => window.sqlTest.action(action), id);
          await page
            .getByRole("button", { name: "Cancel", exact: true })
            .click();
          await expect(sqlEditor.editor).toContainText("409");
        }
        await expect
          .poll(() => page.evaluate(() => localStorage.getItem("mock-drafts")))
          .toContain("409");
        await page.evaluate(() => window.sqlTest.action("newTab"));
        await expect(sqlEditor.editor).not.toContainText("409");
        await sqlEditor.typeQuery("SELECT 512;");
        await expect
          .poll(() =>
            page.evaluate(() => {
              const drafts: { text: string }[] = JSON.parse(
                localStorage.getItem("mock-drafts") ?? "[]",
              );
              return drafts.map((draft) => draft.text.trim()).sort();
            }),
          )
          .toEqual(["SELECT 409;", "SELECT 512;"]);
        await copy.click();
        await expect(sqlEditor.editor).toContainText("409");
        await page.evaluate(async () => {
          for (const { name } of await indexedDB.databases()) {
            if (!name) continue;
            const req = indexedDB.open(name);
            await new Promise<void>((resolve, reject) => {
              req.onerror = () => reject(req.error);
              req.onsuccess = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains("tabQueries")) {
                  db.close();
                  resolve();
                  return;
                }
                const tx = db.transaction("tabQueries", "readwrite");
                tx.objectStore("tabQueries").clear();
                tx.oncomplete = () => {
                  db.close();
                  resolve();
                };
              };
            });
          }
        });
        await page.reload();
        await connectionPage.waitForReady();
        await expect(sqlEditor.editor).toContainText("409");
        await page.evaluate(() => window.sqlTest.action("closeTab"));
        await page.getByRole("button", { name: "Don’t Save" }).click();
        await expect(copy).toHaveCount(0);
        await expect(sqlEditor.editor).toContainText("512");
        await page.evaluate(() => window.sqlTest.action("closeTab"));
        await page.getByRole("button", { name: "Don’t Save" }).click();
        await expect
          .poll(() => page.evaluate(() => localStorage.getItem("mock-drafts")))
          .toBe("[]");
      });
      await test.step("Quitting asks nothing while the workspace is not on screen", async () => {
        await page.evaluate(() => window.sqlTest.action("newTab"));
        await sqlEditor.typeQuery("SELECT 611;");
        const dirty = () =>
          page.evaluate(() => sessionStorage.getItem("mock-dirty"));
        await expect.poll(dirty).toBe("true");
        await page.route("**/api/config", (route) => route.abort());
        await page.reload();
        await expect.poll(dirty).toBe("false");
        await page.unroute("**/api/config");
        await page.reload();
        await connectionPage.waitForReady();
        await expect.poll(dirty).toBe("true");
      });
    } finally {
      removeSqliteDbFile(dbPath);
    }
  });
});
