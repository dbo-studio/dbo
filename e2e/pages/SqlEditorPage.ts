import { expect, type Page, type Locator } from "@playwright/test";
import { API_DB_TIMEOUT, apiRoute, waitForResponseDuring } from "../helpers/network";
import { openSqlEditorFromHeader } from "../helpers/openSqlEditor";
import { BasePage } from "./BasePage";

type MonacoRange = {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
};

/** The part of `window.monaco` the page object reads. */
type MonacoApi = {
  editor: {
    getEditors: () => Array<{
      getModel: () => {
        uri: unknown;
        getValue: () => string;
        getValueInRange: (range: MonacoRange) => string;
        getPositionAt: (offset: number) => { lineNumber: number; column: number };
      };
      getSelection: () => MonacoRange;
      getScrolledVisiblePosition: (position: { lineNumber: number; column: number }) => {
        top: number;
        left: number;
        height: number;
      };
      focus: () => void;
      setSelection: (range: MonacoRange) => void;
    }>;
    getModelMarkers: (filter: { owner: string; resource: unknown }) => MonacoRange[];
  };
};

/**
 * Page Object for SQL Editor
 */
export class SqlEditorPage extends BasePage {
  readonly editor: Locator;
  readonly openEditorButton: Locator;
  readonly saveButton: Locator;
  readonly runButton: Locator;
  readonly formatButton: Locator;
  readonly minifyButton: Locator;

  constructor(page: Page) {
    super(page);

    this.editor = page.locator(".monaco-editor").first();
    this.openEditorButton = page.getByRole("button", { name: /open editor/i });
    this.saveButton = page.getByRole("button", { name: "Save", exact: true });
    this.runButton = page.getByRole("button", { name: "Run query" });
    this.formatButton = page.getByRole("button", { name: "Beautify", exact: true });
    this.minifyButton = page.getByRole("button", { name: /minify/i });
  }

  /** Rows of the open suggestion list. */
  get suggestions(): Locator {
    return this.page.locator(".suggest-widget.visible .monaco-list-row");
  }

  get stopButton(): Locator {
    return this.page.getByTestId("stop-query");
  }

  get runQueryButton(): Locator {
    return this.page.getByTestId("run-query");
  }

  async open(): Promise<void> {
    const run = this.runQueryButton.or(this.runButton);
    const alreadyOpen =
      (await run.isVisible().catch(() => false)) &&
      (await this.editor.isVisible().catch(() => false));
    if (alreadyOpen) {
      return;
    }

    await openSqlEditorFromHeader(this.page);

    await expect(this.editor).toBeVisible({ timeout: 15000 });
    await expect(run).toBeVisible({ timeout: 15000 });
    await this.wait(500);
  }

  /** Select database/schema context used for raw-query metadata and inline edits. */
  async selectContext(database: string, schema?: string): Promise<void> {
    const databaseSelect = this.page.getByTestId("editor-context-database");
    await expect(databaseSelect).toBeVisible({ timeout: 15000 });
    const selectedDatabase = (await databaseSelect.innerText()).trim();
    if (!selectedDatabase.includes(database)) {
      await this.pickSelectOption(databaseSelect, database);
    }

    if (schema !== undefined) {
      const schemaSelect = this.page.getByTestId("editor-context-schema");
      await expect(schemaSelect).toBeVisible({ timeout: 15000 });
      await this.pickSelectOption(schemaSelect, schema);
    }
  }

  async expectContextVisibility(opts: {
    database: boolean;
    schema: boolean;
  }): Promise<void> {
    const databaseSelect = this.page.getByTestId("editor-context-database");
    const schemaSelect = this.page.getByTestId("editor-context-schema");

    if (opts.database) {
      await expect(databaseSelect).toBeVisible({ timeout: 15000 });
    } else {
      await expect(databaseSelect).toHaveCount(0);
    }

    if (opts.schema) {
      await expect(schemaSelect).toBeVisible({ timeout: 15000 });
    } else {
      await expect(schemaSelect).toHaveCount(0);
    }
  }

  async expectSelectedContext(database?: string, schema?: string): Promise<void> {
    if (database !== undefined) {
      const databaseSelect = this.page.getByTestId("editor-context-database");
      await expect(databaseSelect).toBeVisible({ timeout: 15000 });
      await expect(databaseSelect).toContainText(database, { timeout: 15000 });
    }
    if (schema !== undefined) {
      const schemaSelect = this.page.getByTestId("editor-context-schema");
      await expect(schemaSelect).toBeVisible({ timeout: 15000 });
      await expect(schemaSelect).toContainText(schema, { timeout: 15000 });
    }
  }

  /** Header Refresh: reload tree + editor schema/database catalog. */
  async refreshCatalog(): Promise<void> {
    const refresh = this.page.getByRole("button", { name: "refresh", exact: true });
    await expect(refresh).toBeEnabled({ timeout: 10000 });
    await waitForResponseDuring(
      this.page,
      apiRoute.queryAutocomplete,
      () => refresh.click(),
      API_DB_TIMEOUT,
    );
  }

  private async pickSelectOption(
    selectRoot: Locator,
    value: string,
  ): Promise<void> {
    const input = selectRoot.locator("input").first();
    await expect(input).toBeEnabled({ timeout: 15000 });

    await expect(async () => {
      await input.click();
      const option = this.page.getByRole("option", { name: value, exact: true });
      await expect(option).toBeVisible({ timeout: 3000 });
      await option.click();
      await expect(this.page.getByRole("option")).toHaveCount(0, { timeout: 3000 });
      await expect(selectRoot.getByText(value, { exact: true })).toBeVisible({
        timeout: 2000,
      });
    }).toPass({ timeout: 15000 });
  }

  async focus(): Promise<void> {
    await this.editor.click();
  }

  async clearEditor(): Promise<void> {
    await this.focus();
    const selectAll = process.platform === "darwin" ? "Meta+A" : "Control+A";
    await this.page.keyboard.press(selectAll);
  }

  async typeQuery(sql: string): Promise<void> {
    await expect(this.editor).toBeVisible({ timeout: 15000 });

    // Prefer Monaco API — keyboard.type races with SQL autocomplete and drops characters.
    const applied = await this.page.evaluate((value) => {
      const monacoApi = (
        window as unknown as {
          monaco?: {
            editor: {
              getEditors?: () => Array<{
                setValue: (v: string) => void;
                getValue: () => string;
              }>;
              getModels?: () => Array<{ setValue: (v: string) => void }>;
            };
          };
        }
      ).monaco;

      const editors = monacoApi?.editor?.getEditors?.() ?? [];
      if (editors.length > 0) {
        editors[0].setValue(value);
        return editors[0].getValue() === value;
      }

      const models = monacoApi?.editor?.getModels?.() ?? [];
      if (models.length > 0) {
        models[0].setValue(value);
        return true;
      }

      return false;
    }, sql);

    if (!applied) {
      await this.clearEditor();
      await this.page.keyboard.insertText(sql);
    }

    await expect
      .poll(
        async () =>
          this.page.evaluate(() => {
            const monacoApi = (
              window as unknown as {
                monaco?: {
                  editor: {
                    getEditors?: () => Array<{ getValue: () => string }>;
                    getModels?: () => Array<{ getValue: () => string }>;
                  };
                };
              }
            ).monaco;
            const editor = monacoApi?.editor?.getEditors?.()?.[0];
            if (editor) {
              return editor.getValue();
            }
            return monacoApi?.editor?.getModels?.()?.[0]?.getValue() ?? "";
          }),
        { timeout: 10000 },
      )
      .toBe(sql);
  }

  async runQuery(): Promise<void> {
    // Web shortcut is Alt+Enter (not Ctrl+Enter); click the toolbar button instead.
    await waitForResponseDuring(
      this.page,
      apiRoute.queryRaw,
      () => this.clickRun(),
    );
  }

  /** Click Run without waiting for a successful response (Safe Mode gates / cancel). */
  async clickRun(): Promise<void> {
    const run = this.runQueryButton.or(this.runButton);
    await expect(run).toBeVisible({ timeout: 10000 });
    // Prefer the visible match — `.or()` can resolve to a detached/hidden node.
    if (await this.runQueryButton.isVisible().catch(() => false)) {
      await this.runQueryButton.click();
      return;
    }
    await this.runButton.click();
  }

  async stopQuery(): Promise<void> {
    await expect(this.stopButton).toBeVisible({ timeout: 10000 });
    await this.stopButton.click();
  }

  async expectQueryCancelled(): Promise<void> {
    await expect(this.page.getByText(/query cancelled/i)).toBeVisible({
      timeout: 10000,
    });
  }

  async expectPaginationVisible(): Promise<void> {
    await expect(
      this.page.getByRole("button", { name: /next page|previous page/i }).first(),
    ).toBeVisible({ timeout: 10000 });
  }

  async typeAndRun(sql: string): Promise<void> {
    // Postgres/MySQL prepared statements reject multi-command batches.
    for (const statement of splitSqlStatements(sql)) {
      await this.typeQuery(statement);
      await this.runQuery();
    }
  }

  /** Assert the query results grid shows a successful statement run. */
  async expectQuerySucceeded(querySnippet: string): Promise<void> {
    const results = this.page.getByRole("table");
    await expect(results).toBeVisible({ timeout: 15000 });
    await expect(results.getByText(querySnippet, { exact: false })).toBeVisible();
    await expect(results.getByText("OK", { exact: true })).toBeVisible();
  }

  async saveQuery(): Promise<void> {
    await expect(this.saveButton).toBeEnabled({ timeout: 10000 });
    await waitForResponseDuring(
      this.page,
      apiRoute.savedCreate,
      () => this.saveButton.click(),
    );
    await expect(this.page.getByText(/query saved successfully/i)).toBeVisible({
      timeout: 5000,
    });
  }

  async getEditorContent(): Promise<string> {
    return (await this.editor.textContent()) || "";
  }

  async getMonacoValue(): Promise<string> {
    return this.page.evaluate(() => {
      const monacoApi = (
        window as unknown as {
          monaco?: {
            editor: {
              getEditors?: () => Array<{ getValue: () => string }>;
              getModels?: () => Array<{ getValue: () => string }>;
            };
          };
        }
      ).monaco;
      const editor = monacoApi?.editor?.getEditors?.()?.[0];
      if (editor) {
        return editor.getValue();
      }
      return monacoApi?.editor?.getModels?.()?.[0]?.getValue() ?? "";
    });
  }

  /** The words underlined for the last failed run. */
  async queryErrorWords(): Promise<string[]> {
    return this.markedWords("query-error");
  }

  /** The words one source underlines: "query-error" and "live-check" (the database) or "sql-validator" (the editor's own checks). */
  async markedWords(owner: string): Promise<string[]> {
    return this.page.evaluate((from) => {
      const { editor } = (window as unknown as { monaco: MonacoApi }).monaco;
      const model = editor.getEditors()[0].getModel();
      return editor
        .getModelMarkers({ owner: from, resource: model.uri })
        .map((marker) => model.getValueInRange(marker));
    }, owner);
  }

  /** Takes the first correction for the problem at the cursor. */
  async quickFix(): Promise<void> {
    await this.page.evaluate(() => {
      (window as unknown as { monaco: MonacoApi }).monaco.editor.getEditors()[0].focus();
    });
    // Monaco reads the platform from the user agent, which is Windows in these runs.
    await this.page.keyboard.press("Control+.");
    await expect(this.page.locator(".action-widget").getByText(/^Change to/).first()).toBeVisible();
    await this.page.keyboard.press("Enter");
  }

  /** Reads again and again for longer than the checks wait, and expects nothing to be marked. */
  async expectQuietFor(read: () => Promise<string[]>, ms = 1500): Promise<void> {
    const end = Date.now() + ms;
    await expect
      .poll(async () => {
        expect(await read()).toEqual([]);
        return Date.now() > end;
      })
      .toBe(true);
  }

  async selectedText(): Promise<string> {
    return this.page.evaluate(() => {
      const [editor] = (window as unknown as { monaco: MonacoApi }).monaco.editor.getEditors();
      return editor.getModel().getValueInRange(editor.getSelection());
    });
  }

  /** Rests the pointer on the first occurrence of `text`, `offset` characters in. */
  async hoverWord(text: string, offset = 1): Promise<void> {
    // The hover of the previous word closes when the pointer leaves the editor.
    await this.page.mouse.move(0, 0);
    await expect(this.page.locator(".monaco-hover:visible")).toHaveCount(0);
    const box = await this.editor.boundingBox();
    const at = await this.page.evaluate(
      ([wanted, skip]) => {
        const [editor] = (window as unknown as { monaco: MonacoApi }).monaco.editor.getEditors();
        const model = editor.getModel();
        const index = model.getValue().indexOf(wanted as string) + (skip as number);
        return editor.getScrolledVisiblePosition(model.getPositionAt(index));
      },
      [text, offset] as const,
    );
    if (!box) throw new Error("the editor is not on screen");
    await this.page.mouse.move(box.x + at.left + 2, box.y + at.top + at.height / 2, { steps: 4 });
  }

  /** Selects the first occurrence of `text`. */
  async select(text: string): Promise<void> {
    await this.page.evaluate((wanted) => {
      const [editor] = (window as unknown as { monaco: MonacoApi }).monaco.editor.getEditors();
      const model = editor.getModel();
      const start = model.getValue().indexOf(wanted);
      const from = model.getPositionAt(start);
      const to = model.getPositionAt(start + wanted.length);
      editor.setSelection({
        startLineNumber: from.lineNumber,
        startColumn: from.column,
        endLineNumber: to.lineNumber,
        endColumn: to.column,
      });
    }, text);
    expect(await this.selectedText()).toBe(text);
  }

  async formatSql(): Promise<void> {
    await expect(this.formatButton).toBeVisible({ timeout: 10000 });
    await this.formatButton.click();
  }

  async expectEditorContains(text: string): Promise<void> {
    await expect(this.editor).toContainText(text);
  }

  get aiSwitch(): Locator {
    return this.page.getByTestId("query-ai-switch").getByRole("switch");
  }

  async openAiSetup(): Promise<void> {
    await expect(this.aiSwitch).toBeVisible({ timeout: 10000 });
    await this.aiSwitch.click();
    await expect(this.page.getByTestId("ai-setup-form")).toBeVisible({
      timeout: 10000,
    });
  }

  async expectAiEnabled(): Promise<void> {
    await expect(this.aiSwitch).toBeChecked({ timeout: 10000 });
  }
}

/** Split a SQL script into individual statements (ignores `;` inside quotes). */
export function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = "";
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const prev = i > 0 ? sql[i - 1] : "";

    if (ch === "'" && !inDouble && prev !== "\\") {
      inSingle = !inSingle;
      current += ch;
      continue;
    }
    if (ch === '"' && !inSingle && prev !== "\\") {
      inDouble = !inDouble;
      current += ch;
      continue;
    }

    if (ch === ";" && !inSingle && !inDouble) {
      const trimmed = current.trim();
      if (trimmed) {
        statements.push(trimmed);
      }
      current = "";
      continue;
    }

    current += ch;
  }

  const trimmed = current.trim();
  if (trimmed) {
    statements.push(trimmed);
  }

  return statements;
}
