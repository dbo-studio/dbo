import { expect, test, type Page } from "@playwright/test";
import { getDbConfig } from "../../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import { apiRoute, waitForResponseDuring } from "../../helpers/network";
import {
  ensureSqliteDbFile,
  removeSqliteDbFile,
} from "../../helpers/objectFormSqliteLifecycle";
import { mockDesktop } from "../../helpers/sqlDesktop";
import { withConnectionCleanup } from "../../helpers/safeCleanup";
import {
  ConnectionPage,
  SettingsPage,
  SidebarPage,
  SqlEditorPage,
} from "../../pages";

/** Monaco ignores clicks in the first moments of its menu, so click until it closes. */
const pickEditorMenu = async (page: Page, name: string): Promise<void> => {
  const item = page.getByRole("menuitem", { name });
  await expect(item).toBeVisible();
  await expect(async () => {
    if (await item.isVisible()) await item.click({ timeout: 1000 });
    await expect(item).toBeHidden({ timeout: 300 });
  }).toPass({ timeout: 10000 });
};

/** The parts of Monaco these tests read. */
type MonacoWindow = {
  editor: {
    getEditors: () => {
      getModel: () => { getLanguageId: () => string } | null;
      setSelection: (range: Record<string, number>) => void;
    }[];
  };
};

type Disk = Partial<Window["sqlTest"]["files"][string]>;

/** Changes a file the way another program would. */
const change = (page: Page, path: string, next: Disk): Promise<void> =>
  page.evaluate(
    ([target, patch]) => {
      const { files } = window.sqlTest;
      const old = files[target];
      files[target] = {
        text: "",
        encoding: "utf-8",
        eol: "LF",
        ...old,
        mtimeMs: (old?.mtimeMs ?? 0) + 10,
        ...patch,
      };
    },
    [path, next] as const,
  );
const focusWindow = (page: Page): Promise<void> =>
  page.evaluate(() => void window.dispatchEvent(new Event("focus")));
const openFile = (page: Page, path: string): Promise<void> =>
  page.evaluate((selected) => {
    window.sqlTest.selected = [selected];
    window.sqlTest.action("openSqlFile");
  }, path);
const disk = (page: Page, path: string): Promise<Disk | undefined> =>
  page.evaluate((target) => window.sqlTest.files[target], path);
const tabOf = (page: Page, name: string) =>
  page.locator("[data-tab-id]").filter({ hasText: name });

async function withDesktop(
  page: Page,
  suffix: string,
  run: (sqlEditor: SqlEditorPage) => Promise<void>,
): Promise<void> {
  const connectionName = `sql-desk-${suffix}`;
  const dbPath = `/tmp/dbo-e2e-sql-desk-${suffix}.db`;
  await mockDesktop(page);
  await withConnectionCleanup(page, connectionName, async () => {
    try {
      const connectionPage = new ConnectionPage(page);
      ensureSqliteDbFile(dbPath);
      await connectionPage.goto();
      await connectionPage.waitForReady();
      await connectionPage.setupConnection(
        getDbConfig("sqlite", connectionName, dbPath),
      );
      await run(new SqlEditorPage(page));
    } finally {
      removeSqliteDbFile(dbPath);
    }
  });
}

test.describe("SQL files on the desktop", () => {
  test.setTimeout(120000);

  test("notices edits made outside DBO without losing work", async ({
    page,
  }, testInfo) => {
    await withDesktop(page, uniqueTestSuffix(testInfo), async (sqlEditor) => {
      const path = "/reports/sales.sql";
      const tab = tabOf(page, "sales.sql");
      const notice = page.getByTestId("sql-file-notice");
      await change(page, path, { text: "SELECT 1;" });
      await openFile(page, path);
      await expect(sqlEditor.editor).toContainText("SELECT 1;");

      await test.step("A clean tab reloads by itself while it is on screen", async () => {
        await change(page, path, { text: "SELECT 2;" });
        await expect(sqlEditor.editor).toContainText("SELECT 2;");
        await expect(
          page.getByText("sales.sql changed on disk and was reloaded."),
        ).toBeVisible();
        await expect(tab).toHaveAttribute("data-dirty", "false");
      });

      await test.step("A new date without new text is no change", async () => {
        await sqlEditor.typeQuery("SELECT 3;");
        await change(page, path, {});
        await focusWindow(page);
        await page.keyboard.press("Control+s");
        await expect(tab).toHaveAttribute("data-dirty", "false");
        expect((await disk(page, path))?.text).toBe("SELECT 3;");
        await expect(notice).toHaveCount(0);
      });

      await test.step("Unsaved edits get a choice: compare and keep mine", async () => {
        await sqlEditor.typeQuery("SELECT 4;");
        await change(page, path, { text: "SELECT 5;" });
        await focusWindow(page);
        await expect(notice).toContainText("changed on disk");
        await expect(sqlEditor.editor).toContainText("SELECT 4;");

        await notice.getByRole("button", { name: "Compare" }).click();
        const diff = page.getByTestId("sql-file-diff");
        await expect(diff).toContainText("SELECT 5;");
        await expect(diff).toContainText("SELECT 4;");
        await page
          .getByRole("dialog")
          .getByRole("button", { name: "Keep mine" })
          .click();
        await expect(notice).toHaveCount(0);
        await expect(tab).toHaveAttribute("data-dirty", "true");
        await sqlEditor.focus();
        await page.keyboard.press("Control+s");
        await expect(tab).toHaveAttribute("data-dirty", "false");
        expect((await disk(page, path))?.text).toBe("SELECT 4;");
      });

      await test.step("Reload takes the version on disk", async () => {
        await sqlEditor.typeQuery("SELECT 6;");
        await change(page, path, { text: "SELECT 7;" });
        await focusWindow(page);
        await notice.getByRole("button", { name: "Reload" }).click();
        await expect(sqlEditor.editor).toContainText("SELECT 7;");
        await expect(notice).toHaveCount(0);
        await expect(tab).toHaveAttribute("data-dirty", "false");
      });

      await test.step("A deleted file keeps its text in the tab", async () => {
        await page.evaluate(
          (target) => delete window.sqlTest.files[target],
          path,
        );
        await focusWindow(page);
        await expect(notice).toContainText("deleted or moved");
        await expect(sqlEditor.editor).toContainText("SELECT 7;");
      });
    });
  });

  test("handles other encodings and large files", async ({
    page,
  }, testInfo) => {
    await withDesktop(page, uniqueTestSuffix(testInfo), async (sqlEditor) => {
      const notice = page.getByTestId("sql-file-notice");

      await test.step("UTF-16 is edited and saved as UTF-16", async () => {
        const path = "/reports/wide.sql";
        await change(page, path, {
          text: "SELECT 1;\r\n",
          encoding: "utf-16le",
          eol: "CRLF",
        });
        await openFile(page, path);
        await sqlEditor.typeQuery("SELECT 'é';");
        await page.keyboard.press("Control+s");
        await expect(tabOf(page, "wide.sql")).toHaveAttribute(
          "data-dirty",
          "false",
        );
        expect(await disk(page, path)).toMatchObject({
          text: "SELECT 'é';",
          encoding: "utf-16le",
          eol: "CRLF",
        });
      });

      await test.step("Another encoding is read-only until converted", async () => {
        const path = "/reports/legacy.sql";
        await change(page, path, {
          text: "SELECT 'ü';",
          encoding: "other",
          detected: "windows-1252",
        });
        await openFile(page, path);
        await expect(notice).toContainText("windows-1252");
        await sqlEditor.focus();
        await page.keyboard.type("x");
        expect(await sqlEditor.getMonacoValue()).toBe("SELECT 'ü';");

        await notice.getByRole("button", { name: "Convert to UTF-8" }).click();
        await expect(notice).toHaveCount(0);
        const tab = tabOf(page, "legacy.sql");
        await expect(tab).toHaveAttribute("data-dirty", "true");
        expect((await disk(page, path))?.encoding).toBe("other");
        await page.keyboard.press("Control+s");
        await expect(tab).toHaveAttribute("data-dirty", "false");
        expect(await disk(page, path)).toMatchObject({
          text: "SELECT 'ü';",
          encoding: "utf-8",
        });
      });

      await test.step("Over 5 MB opens as plain text with a warning; over 64 MB is refused", async () => {
        const path = "/reports/dump.sql";
        await page.evaluate((target) => {
          window.sqlTest.files[target] = {
            text: "INSERT INTO t VALUES (1);\n".repeat(210_000),
            mtimeMs: 1,
          };
        }, path);
        await openFile(page, path);
        await expect(notice).toContainText("Large file");
        await expect
          .poll(() =>
            page.evaluate(() => {
              const { monaco } = window as unknown as {
                monaco: MonacoWindow;
              };
              return monaco.editor.getEditors()[0].getModel()?.getLanguageId();
            }),
          )
          .toBe("plaintext");

        await change(page, "/reports/huge.sql", { error: "TooLarge" });
        await openFile(page, "/reports/huge.sql");
        await expect(page.getByText("larger than 64 MB")).toBeVisible();
        await expect(tabOf(page, "huge.sql")).toHaveCount(0);
      });
    });
  });

  test("lists recent files and reopens the last session on request", async ({
    page,
  }, testInfo) => {
    await withDesktop(page, uniqueTestSuffix(testInfo), async (sqlEditor) => {
      const connectionPage = new ConnectionPage(page);
      await change(page, "/reports/a.sql", { text: "SELECT 11;" });
      await change(page, "/reports/b.sql", { text: "SELECT 12;" });
      await openFile(page, "/reports/a.sql");
      await expect(tabOf(page, "a.sql")).toHaveCount(1);
      await openFile(page, "/reports/b.sql");
      await expect(tabOf(page, "b.sql")).toHaveCount(1);

      await test.step("Pin one file and clear the rest", async () => {
        await page.evaluate(() => window.sqlTest.action("recentSql"));
        const dialog = page.getByRole("dialog");
        await dialog.getByRole("button", { name: "Pin a.sql" }).click();
        await expect(
          dialog.getByRole("button", { name: "Unpin a.sql" }),
        ).toBeVisible();
        await dialog.getByRole("button", { name: "Clear unpinned" }).click();
        await expect(dialog).not.toContainText("b.sql");
        await dialog
          .getByRole("button", { name: "Close", exact: true })
          .click();
      });

      await test.step("The palette opens with recent files, and the menu focuses an open one", async () => {
        await page.keyboard.press("Control+k");
        await expect(page.getByRole("option").first()).toContainText("a.sql");
        await page.getByRole("option").first().click();
        await expect(sqlEditor.editor).toContainText("SELECT 11;");
        await page.evaluate(() =>
          window.sqlTest.action("recentSql:/reports/b.sql"),
        );
        await expect(sqlEditor.editor).toContainText("SELECT 12;");
        await expect(tabOf(page, "b.sql")).toHaveCount(1);
      });

      // A new window starts with an empty sessionStorage, except for the mocked disk.
      const relaunch = async (): Promise<void> => {
        await page.evaluate(() =>
          Object.keys(sessionStorage)
            .filter((key) => key.startsWith("sql-files-launched"))
            .forEach((key) => sessionStorage.removeItem(key)),
        );
        await page.reload();
        await connectionPage.waitForReady();
      };

      await test.step("Files come back after a restart by default", async () => {
        await relaunch();
        await expect(tabOf(page, "a.sql")).toHaveCount(1);
        await expect(tabOf(page, "b.sql")).toHaveCount(1);
      });

      await test.step("Turned off, only files with unsaved edits come back", async () => {
        await tabOf(page, "b.sql").click();
        await sqlEditor.typeQuery("SELECT 99;");
        await expect(tabOf(page, "b.sql")).toHaveAttribute(
          "data-dirty",
          "true",
        );
        await expect
          .poll(() => page.evaluate(() => localStorage.getItem("mock-drafts")))
          .toContain("SELECT 99;");
        const settings = new SettingsPage(page);
        await settings.open();
        await page.getByRole("switch", { name: "Reopen SQL files" }).click();
        await page.reload();
        await connectionPage.waitForReady();
        await expect(tabOf(page, "a.sql")).toHaveCount(1);

        await relaunch();
        await expect(tabOf(page, "b.sql")).toHaveCount(1);
        await expect(tabOf(page, "a.sql")).toHaveCount(0);
        await tabOf(page, "b.sql").click();
        await expect(sqlEditor.editor).toContainText("SELECT 99;");
      });
    });
  });

  test("browses and manages folders of scripts", async ({ page }, testInfo) => {
    await withDesktop(page, uniqueTestSuffix(testInfo), async (sqlEditor) => {
      const files = page.getByTestId("script-file");
      const folders = page.getByTestId("script-folder");
      const menu = (name: string) =>
        page.getByRole("menuitem", { name, exact: true });

      await test.step("Add a folder from the empty panel", async () => {
        await change(page, "/work/top.sql", { text: "SELECT 21;" });
        await change(page, "/work/daily/sales.sql", { text: "SELECT 22;" });
        await page.evaluate(() => (window.sqlTest.folder = "/work"));
        await page.getByTestId("sidebar-tab-scripts").click();
        await expect(
          page.getByText("Add a folder with your .sql files"),
        ).toBeVisible();
        await page.getByRole("button", { name: "Add folder" }).click();
        await expect(files).toHaveText(["top.sql"]);
      });

      await test.step("Open a file from a nested folder", async () => {
        await folders.filter({ hasText: "daily" }).click();
        await files.filter({ hasText: "sales.sql" }).dblclick();
        await expect(tabOf(page, "sales.sql")).toHaveCount(1);
        await expect(sqlEditor.editor).toContainText("SELECT 22;");
      });

      await test.step("Create a file; a taken name keeps the dialog open", async () => {
        await folders.filter({ hasText: "work" }).click({ button: "right" });
        await menu("New file").click();
        const name = page.getByTestId("script-name-input");
        await name.fill("top.sql");
        await name.press("Enter");
        await expect(
          page.getByText("A file with this name already exists."),
        ).toBeVisible();
        await name.fill("fresh");
        await name.press("Enter");
        await expect(name).toBeHidden();
        await expect(tabOf(page, "fresh.sql")).toHaveCount(1);
        await expect(files.filter({ hasText: "fresh.sql" })).toBeVisible();
      });

      await test.step("Renaming moves the open tab along", async () => {
        await files.filter({ hasText: "sales.sql" }).click({ button: "right" });
        await menu("Rename").click();
        const name = page.getByTestId("script-name-input");
        await name.fill("orders.sql");
        await name.press("Enter");
        await expect(tabOf(page, "orders.sql")).toHaveCount(1);
        await expect(tabOf(page, "sales.sql")).toHaveCount(0);
        await tabOf(page, "orders.sql").click();
        await sqlEditor.typeQuery("SELECT 23;");
        await page.keyboard.press("Control+s");
        await expect
          .poll(async () => (await disk(page, "/work/daily/orders.sql"))?.text)
          .toBe("SELECT 23;");
      });

      await test.step("Show in folder, then move to trash after a confirmation", async () => {
        await files.filter({ hasText: "top.sql" }).click({ button: "right" });
        await menu("Show in folder").click();
        expect(await page.evaluate(() => window.sqlTest.revealed)).toEqual([
          "/work/top.sql",
        ]);
        await files.filter({ hasText: "top.sql" }).click({ button: "right" });
        await menu("Move to trash").click();
        await expect(
          page.getByText("Move top.sql to the trash?"),
        ).toBeVisible();
        await page.getByRole("button", { name: "Delete", exact: true }).click();
        await expect(files.filter({ hasText: "top.sql" })).toHaveCount(0);
      });

      await test.step("The watcher and the search see new files", async () => {
        await change(page, "/work/later.sql", { text: "SELECT 24;" });
        await page.evaluate(() => window.sqlTest.emit("scripts://changed"));
        await expect(files.filter({ hasText: "later.sql" })).toBeVisible();
        await page.keyboard.press("Control+k");
        await page.getByTestId("command-palette-input").fill("later");
        await page.getByRole("option", { name: /later\.sql/ }).click();
        await expect(sqlEditor.editor).toContainText("SELECT 24;");
      });

      await test.step("Removing the folder leaves the files alone", async () => {
        await folders.filter({ hasText: "work" }).click({ button: "right" });
        await menu("Remove folder from list").click();
        await expect(folders).toHaveCount(0);
        expect(await disk(page, "/work/later.sql")).toBeDefined();
      });
    });
  });

  test("moves SQL between files, saved queries and history", async ({
    page,
  }, testInfo) => {
    await withDesktop(page, uniqueTestSuffix(testInfo), async (sqlEditor) => {
      const path = "/reports/monthly.sql";
      const text = "SELECT 31 AS a;\r\nSELECT ';' AS b;\r\n";
      const sidebar = new SidebarPage(page);
      const tabMenu = async (name: string): Promise<void> => {
        await tabOf(page, "monthly.sql").first().click({ button: "right" });
        await page.getByRole("menuitem", { name, exact: true }).click();
      };
      await change(page, path, { text, eol: "CRLF" });
      await openFile(page, path);
      await expect(sqlEditor.editor).toContainText("SELECT 31");

      await test.step("Run the statement under the cursor; results and history name the file", async () => {
        await page
          .locator(".view-line")
          .filter({ hasText: "AS b" })
          .click({ button: "right" });
        const response = await waitForResponseDuring(
          page,
          apiRoute.queryRaw,
          () => pickEditorMenu(page, "Run current statement"),
        );
        expect(response.request().postDataJSON()).toMatchObject({
          query: "SELECT ';' AS b;",
          sourceFile: path,
        });
        await expect(page.getByTestId("result-source")).toHaveText(path);
        await sidebar.switchTo("History");
        await expect(page.getByTestId("history-source").first()).toHaveText(
          "monthly.sql",
        );
      });

      await test.step("A file saved as a query exports back unchanged", async () => {
        await tabMenu("Save to saved queries");
        await expect(page.getByText(/query saved successfully/i)).toBeVisible();
        await sidebar.switchTo("Queries");
        await page.evaluate(
          () => (window.sqlTest.destination = "/reports/back.sql"),
        );
        await sidebar.openItemContextMenu("monthly");
        await sidebar.clickContextMenuItem("Export to file…");
        await expect(page.getByText("Saved back.sql")).toBeVisible();
        const saved = await disk(page, "/reports/back.sql");
        expect(saved?.eol).toBe("CRLF");
        expect(saved?.text?.replace(/\r?\n/g, "\r\n")).toBe(text);
      });

      await test.step("Save only the selection as a file", async () => {
        await page.evaluate(() => {
          window.sqlTest.destination = "/reports/part.sql";
          const { monaco } = window as unknown as {
            monaco: MonacoWindow;
          };
          monaco.editor.getEditors()[0].setSelection({
            startLineNumber: 1,
            startColumn: 1,
            endLineNumber: 1,
            endColumn: 16,
          });
        });
        await page
          .locator(".view-line")
          .first()
          .click({ button: "right", position: { x: 20, y: 5 } });
        await pickEditorMenu(page, "Save selection as file…");
        await expect(page.getByText("Saved part.sql")).toBeVisible();
        expect((await disk(page, "/reports/part.sql"))?.text).toBe(
          "SELECT 31 AS a;",
        );
      });

      await test.step("Duplicate the tab as a new file", async () => {
        await page.evaluate(
          () => (window.sqlTest.destination = "/reports/twin.sql"),
        );
        await tabMenu("Duplicate as new file…");
        await expect(tabOf(page, "twin.sql")).toHaveAttribute(
          "data-dirty",
          "false",
        );
        await expect(tabOf(page, "monthly.sql")).toHaveCount(1);
      });
    });
  });
});
