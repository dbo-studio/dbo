import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { getDbConfig } from "../../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import {
  ensureSqliteDbFile,
  removeSqliteDbFile,
} from "../../helpers/objectFormSqliteLifecycle";
import { withConnectionCleanup } from "../../helpers/safeCleanup";
import { ConnectionPage, SqlEditorPage } from "../../pages";

const tabOf = (page: Page, name: string) =>
  page.locator("[data-tab-id]").filter({ hasText: name });
const runCommand = async (page: Page, label: string): Promise<void> => {
  await page.keyboard.press("Alt+K");
  await page.getByTestId("command-palette-input").fill(label);
  await page.getByRole("option", { name: label, exact: true }).click();
};

/**
 * Native pickers cannot be driven, so they return real file handles from the browser's private file system.
 * Without them the app uses an upload field and downloads.
 */
const mockPickers = async (page: Page, supported: boolean): Promise<void> => {
  await page.addInitScript((enabled) => {
    if (!enabled) {
      Object.assign(window, {
        showOpenFilePicker: undefined,
        showSaveFilePicker: undefined,
      });
      return;
    }
    const names = ["report.sql", "copy.sql"];
    const handles = new Map<string, FileSystemFileHandle>();
    const ready = navigator.storage
      .getDirectory()
      .then((root) =>
        Promise.all(
          names.map(async (name) =>
            handles.set(name, await root.getFileHandle(name, { create: true })),
          ),
        ),
      );
    Object.assign(window, {
      showOpenFilePicker: () => ready.then(() => [handles.get("report.sql")]),
      showSaveFilePicker: () => ready.then(() => handles.get("copy.sql")),
    });

    // Playwright's Chromium crashes when it reads one of these handles back from IndexedDB, which Chrome does not.
    // So the store keeps the name, and reading it gives the handle again.
    const { get, put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function (value: unknown, key) {
      const stored =
        value instanceof FileSystemFileHandle
          ? { mockHandle: value.name }
          : value;
      return key === undefined
        ? put.call(this, stored)
        : put.call(this, stored, key);
    };
    IDBObjectStore.prototype.get = function (query) {
      const request = get.call(this, query);
      const result = Object.getOwnPropertyDescriptor(
        IDBRequest.prototype,
        "result",
      )?.get;
      Object.defineProperty(request, "result", {
        get: () => {
          const value = result?.call(request) as
            { mockHandle?: string } | undefined;
          return value?.mockHandle ? handles.get(value.mockHandle) : value;
        },
      });
      return request;
    };
  }, supported);
};
const writeFile = (page: Page, name: string, bytes: number[]): Promise<void> =>
  page.evaluate(
    async ([target, data]) => {
      const root = await navigator.storage.getDirectory();
      const handle = await root.getFileHandle(target, { create: true });
      const stream = await handle.createWritable();
      await stream.write(new Uint8Array(data));
      await stream.close();
    },
    [name, bytes] as const,
  );
const readBytes = (page: Page, name: string): Promise<number[]> =>
  page.evaluate(async (target) => {
    const root = await navigator.storage.getDirectory();
    const file = await (await root.getFileHandle(target)).getFile();
    return [...new Uint8Array(await file.arrayBuffer())];
  }, name);
/** Editor text is written to IndexedDB shortly after typing stops. */
const storedQueries = (page: Page): Promise<string[]> =>
  page.evaluate(async () => {
    const found: string[] = [];
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name ?? "");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      if (db.objectStoreNames.contains("tabQueries"))
        found.push(
          ...(await new Promise<string[]>((resolve) => {
            const all = db
              .transaction("tabQueries")
              .objectStore("tabQueries")
              .getAll();
            all.onsuccess = () =>
              resolve(all.result.map((row: { query: string }) => row.query));
          })),
        );
      db.close();
    }
    return found;
  });
const utf16 = (text: string): number[] => [
  ...Buffer.from("\ufeff" + text, "utf16le"),
];

async function withWeb(
  page: Page,
  suffix: string,
  run: (sqlEditor: SqlEditorPage, reload: () => Promise<void>) => Promise<void>,
): Promise<void> {
  const connectionName = `sql-web-${suffix}`;
  const dbPath = `/tmp/dbo-e2e-sql-web-${suffix}.db`;
  await withConnectionCleanup(page, connectionName, async () => {
    try {
      const connectionPage = new ConnectionPage(page);
      ensureSqliteDbFile(dbPath);
      await connectionPage.goto();
      await connectionPage.waitForReady();
      await connectionPage.setupConnection(
        getDbConfig("sqlite", connectionName, dbPath),
      );
      await run(new SqlEditorPage(page), async () => {
        await page.reload();
        await connectionPage.waitForReady();
      });
    } finally {
      removeSqliteDbFile(dbPath);
    }
  });
}

test.describe("SQL files in the browser", () => {
  test.setTimeout(120000);

  test("opens, saves and recovers files through file handles", async ({
    page,
  }, testInfo) => {
    await mockPickers(page, true);
    await withWeb(
      page,
      uniqueTestSuffix(testInfo),
      async (sqlEditor, reload) => {
        const tab = tabOf(page, "report.sql");

        await test.step("Open a UTF-16 file twice and get one tab", async () => {
          await writeFile(page, "report.sql", utf16("SELECT 1;\r\n"));
          await runCommand(page, "Open SQL file…");
          await expect(sqlEditor.editor).toContainText("SELECT 1;");
          await runCommand(page, "Open SQL file…");
          await expect(tab).toHaveCount(1);
        });

        await test.step("Save writes back the same encoding and line endings", async () => {
          await sqlEditor.typeQuery("SELECT 'é';\nSELECT 2;\n");
          await expect(tab).toHaveAttribute("data-dirty", "true");
          await page.keyboard.press("Control+s");
          await expect(tab).toHaveAttribute("data-dirty", "false");
          expect(await readBytes(page, "report.sql")).toEqual(
            utf16("SELECT 'é';\r\nSELECT 2;\r\n"),
          );
        });

        await test.step("Unsaved text and the link to the file survive a restart", async () => {
          await sqlEditor.typeQuery("SELECT 3;");
          await expect(tab).toHaveAttribute("data-dirty", "true");
          await expect.poll(() => storedQueries(page)).toContain("SELECT 3;");
          await reload();
          await expect(sqlEditor.editor).toContainText("SELECT 3;");
          await expect(tab).toHaveAttribute("data-dirty", "true");
          await sqlEditor.focus();
          await page.keyboard.press("Control+s");
          await expect(tab).toHaveAttribute("data-dirty", "false");
          expect(await readBytes(page, "report.sql")).toEqual(
            utf16("SELECT 3;"),
          );
        });

        await test.step("Edits from another program are picked up", async () => {
          await writeFile(page, "report.sql", utf16("SELECT 4;"));
          await expect(sqlEditor.editor).toContainText("SELECT 4;");
        });

        await test.step("Save as moves the tab to the new file", async () => {
          await runCommand(page, "Save as file…");
          await expect(tabOf(page, "copy.sql")).toHaveCount(1);
          expect(await readBytes(page, "copy.sql")).toEqual(utf16("SELECT 4;"));
        });

        await test.step("Closing asks only about unsaved edits", async () => {
          const copy = tabOf(page, "copy.sql");
          await sqlEditor.typeQuery("SELECT 5;");
          await copy.locator("svg").last().click();
          await page
            .getByRole("button", { name: "Save", exact: true })
            .last()
            .click();
          await expect(copy).toHaveCount(0);
          expect(await readBytes(page, "copy.sql")).toEqual(utf16("SELECT 5;"));
        });
      },
    );
  });

  test("falls back to upload and download", async ({ page }, testInfo) => {
    await mockPickers(page, false);
    await withWeb(page, uniqueTestSuffix(testInfo), async (sqlEditor) => {
      const tab = tabOf(page, "upload.sql");

      await test.step("Open with the file field", async () => {
        const chooser = page.waitForEvent("filechooser");
        await runCommand(page, "Open SQL file…");
        await (
          await chooser
        ).setFiles({
          name: "upload.sql",
          mimeType: "application/sql",
          buffer: Buffer.from("SELECT 6;\r\n"),
        });
        await expect(sqlEditor.editor).toContainText("SELECT 6;");
      });

      await test.step("Save downloads the edited file", async () => {
        await sqlEditor.typeQuery("SELECT 7;\n");
        await expect(tab).toHaveAttribute("data-dirty", "true");
        const download = page.waitForEvent("download");
        await page.keyboard.press("Control+s");
        const file = await download;
        expect(file.suggestedFilename()).toBe("upload.sql");
        expect(await readFile(await file.path(), "utf8")).toBe("SELECT 7;\r\n");
        await expect(tab).toHaveAttribute("data-dirty", "false");
      });
    });
  });
});
