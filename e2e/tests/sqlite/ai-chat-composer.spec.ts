import { expect, test, type Page } from "@playwright/test";
import { getDbConfig } from "../../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import { clearActiveAiProfile, saveAiSetup } from "../../helpers/aiSetup";
import { ensureSqliteDbFile } from "../../helpers/objectFormSqliteLifecycle";
import { withConnectionCleanup } from "../../helpers/safeCleanup";
import { ConnectionPage, SettingsPage, SqlEditorPage } from "../../pages";

/** Composer shortcuts and message polish against a mocked NDJSON stream. */

type Event = Record<string, unknown>;

const ndjson = (events: Event[]): string => events.map((event) => JSON.stringify(event)).join("\n") + "\n";

const message = (type: string, content: string, language = "text") => ({
  role: "assistant",
  type,
  language,
  content,
  createdAt: new Date().toISOString(),
});

const done = (messages: unknown[]): Event => ({ type: "done", chatId: 0, title: "composer e2e", messages });

async function openAssistant(page: Page): Promise<void> {
  const settingsPage = new SettingsPage(page);
  await settingsPage.openRightSidebar();
  await page.getByTestId("ai-empty-quick-setup").click();
  await expect(settingsPage.aiSetupForm()).toBeVisible({ timeout: 15000 });
  await saveAiSetup(page, "sk-e2e-fake-key");
  await expect(page.getByPlaceholder(/ask anything/i)).toBeVisible({ timeout: 15000 });
}

async function send(page: Page, text: string): Promise<void> {
  const composer = page.getByPlaceholder(/ask anything/i);
  await composer.fill(text);
  await composer.press("Enter");
}

test.describe("AI chat composer and message polish", () => {
  test("shortcuts, copy error, code fences, table actions, diagram thumbnail", async ({ page, context }, testInfo) => {
    const suffix = uniqueTestSuffix(testInfo);
    const connectionName = `ai-composer-${suffix}`;
    const table = `e2e_composer_items_${suffix}`;
    const dbPath = `/tmp/dbo-e2e-ai-composer-${suffix}.db`;
    const select = `SELECT id, name FROM ${table}`;
    ensureSqliteDbFile(dbPath);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);

    await withConnectionCleanup(page, connectionName, async () => {
      const connectionPage = new ConnectionPage(page);
      const sqlEditor = new SqlEditorPage(page);

      await page.route("**/api/ai/chat/stream", async (route) => {
        const body = route.request().postDataJSON() as { message: string };
        let events: Event[];

        switch (body.message) {
          case "boom":
            events = [{ type: "error", message: "Provider exploded" }];
            break;
          case "fence":
            events = [
              done([message("explanation", "Try this:\n\n```sql\nSELECT 1 AS one;\n```\n\nDone.")]),
            ];
            break;
          case "table": {
            const trace = {
              id: "call_sql",
              name: "execute_sql",
              args: JSON.stringify({ sql: select }),
              status: "done",
              result: JSON.stringify({ query: `${select} LIMIT 100`, rows: [{ id: 1, name: "alpha" }], count: 1 }),
              durationMs: 3,
            };
            events = [
              { type: "tool_start", id: trace.id, label: trace.name, content: trace.args },
              { type: "tool_result", id: trace.id, label: trace.name, content: trace.result, durationMs: 3 },
              done([
                { ...message("tool", JSON.stringify(trace), "json") },
                message("explanation", "One row."),
              ]),
            ];
            break;
          }
          case "diagram": {
            const changeset = {
              id: 9001,
              undoSql: [],
              chatId: 0,
              connectionId: 1,
              ops: [
                {
                  op: "create_table",
                  table: "posts",
                  columns: [{ name: "id", type: "INTEGER", primary: true }],
                  position: 0,
                  status: "pending",
                  tableId: "posts",
                },
              ],
              diagramOps: [
                {
                  op: "add",
                  target: "node",
                  id: "posts",
                  value: { id: "posts", kind: "table", name: "posts", columns: [] },
                },
                {
                  op: "add",
                  target: "edge",
                  id: "fk:posts->users",
                  value: { id: "fk:posts->users", source: "posts", target: "users", sourceColumns: ["user_id"], targetColumns: ["id"] },
                },
              ],
            };
            events = [
              { type: "diagram_diff", id: String(changeset.id), data: changeset },
              done([message("diagram_diff", JSON.stringify({ changesetId: changeset.id }), "json")]),
            ];
            break;
          }
          default:
            events = [done([message("explanation", `echo: ${body.message}`)])];
        }

        await route.fulfill({ status: 200, contentType: "application/x-ndjson", body: ndjson(events) });
      });

      await clearActiveAiProfile(page);
      await connectionPage.goto();
      await connectionPage.waitForReady();
      await connectionPage.setupConnection(getDbConfig("sqlite", connectionName, dbPath));
      await sqlEditor.open();
      await sqlEditor.typeAndRun(`CREATE TABLE ${table} (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO ${table} VALUES (1, 'alpha');`);
      await openAssistant(page);
      const composer = page.getByPlaceholder(/ask anything/i);

      await test.step("Up arrow recalls the last message; Ctrl+Shift+Backspace clears", async () => {
        await send(page, "first question");
        await expect(page.getByText("echo: first question")).toBeVisible({ timeout: 15000 });

        await composer.focus();
        await composer.press("ArrowUp");
        await expect(composer).toHaveAttribute("data-composer-text", "first question");

        await composer.press("Control+Shift+Backspace");
        await expect(composer).toHaveAttribute("data-composer-text", "");

        // Up arrow only recalls when the composer is empty.
        await composer.fill("typed");
        await composer.press("ArrowUp");
        await expect(composer).toHaveAttribute("data-composer-text", "typed");
        await composer.press("Control+Shift+Backspace");
      });

      await test.step("Error block offers Retry and Copy error", async () => {
        await send(page, "boom");
        await expect(page.getByTestId("ai-error-text")).toHaveText("Provider exploded", { timeout: 15000 });
        await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
        await page.getByTestId("ai-error-copy").click();
        await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Provider exploded");
      });

      await test.step("Code fences in markdown get language badge and actions", async () => {
        await send(page, "fence");
        await expect(page.getByTestId("ai-code-language").last()).toHaveText("sql", { timeout: 15000 });
        await expect(page.getByTestId("ai-code-open-tab").last()).toBeVisible();
        await expect(page.getByTestId("ai-code-block").last()).toHaveCSS("direction", "ltr");
      });

      await test.step("Persian composer text and the sent bubble follow dir=auto", async () => {
        await composer.fill("یه گزارش از users");
        await expect(composer).toHaveAttribute("dir", "auto");
        await composer.press("Enter");
        await expect(page.getByTestId("ai-user-message").last()).toHaveAttribute("dir", "auto");
        await expect(page.getByTestId("ai-user-message").last()).toHaveText("یه گزارش از users");
      });

      await test.step("Edit opens the composer on the user bubble", async () => {
        await send(page, "edit me");
        await expect(page.getByTestId("ai-user-message").last()).toHaveText("edit me");
        const stickyUsers = page.getByTestId("ai-sticky-user");
        await expect(stickyUsers).toHaveCount(await page.getByTestId("ai-user-message").count());
        await expect(stickyUsers.first()).toHaveCSS("position", "sticky");
        await expect(stickyUsers.last()).toHaveCSS("position", "sticky");
        await expect(stickyUsers.last()).toContainText("edit me");
        await page.getByTestId("ai-edit-message").last().click();
        const inline = page.getByTestId("ai-edit-input");
        await expect(inline).toHaveAttribute("data-composer-text", "edit me");
        await expect(page.getByTestId("ai-inline-composer")).toHaveCSS("position", "sticky");
        await expect(page.getByTestId("ai-chat-input")).toHaveAttribute("data-composer-text", "");
        await expect(page.getByTestId("ai-composer-field")).toHaveCount(2);
        await page.getByTestId("ai-chat-input").click();
        await expect(page.getByTestId("ai-inline-composer")).toHaveCount(0);
        await expect(page.getByTestId("ai-sticky-user").last()).toHaveCSS("position", "sticky");
        await expect(page.getByTestId("ai-user-message").last()).toHaveText("edit me");
        await page.getByTestId("ai-edit-message").last().click();
        await inline.fill("edited");
        await inline.press("Enter");
        await expect(page.getByText("echo: edited")).toBeVisible({ timeout: 15000 });
        await expect(page.getByTestId("ai-user-message").last()).toHaveText("edited");
        await expect(page.getByTestId("ai-sticky-user").last()).toContainText("edited");
      });

      await test.step("Result table: Copy JSON, Rerun, tool-card link", async () => {
        await send(page, "table");
        const card = page.getByTestId("ai-tool-card").last();
        await expect(card).toBeVisible({ timeout: 15000 });
        await card.getByTestId("ai-tool-step").click();

        await page.getByTestId("ai-table-copy-json").last().click();
        await expect
          .poll(() => page.evaluate(() => navigator.clipboard.readText()))
          .toContain('"name": "alpha"');

        await page.getByTestId("ai-table-rerun").last().click();
        await expect(page.getByTestId("ai-table-row-count").last()).toContainText("1");

        await expect(card.getByTestId("ai-tool-link")).toBeVisible();
      });

      await test.step("Diagram proposal shows a thumbnail", async () => {
        await send(page, "diagram");
        const thumbnail = page.getByTestId("ai-diagram-thumbnail").last();
        await expect(thumbnail).toBeVisible({ timeout: 15000 });
        await expect(thumbnail).toContainText("posts");
      });

      await test.step("Shortcuts panel documents the new keys", async () => {
        await page.keyboard.press("Alt+/");
        await expect(page.getByText("Clear message input")).toBeVisible({ timeout: 10000 });
        await expect(page.getByText(/Edit last message/)).toBeVisible();
      });
    });
  });

  test("right-click menus copy message text and edit the composer", async ({ page, context }, testInfo) => {
    const suffix = uniqueTestSuffix(testInfo);
    const connectionName = `ai-ctxmenu-${suffix}`;
    const dbPath = `/tmp/dbo-e2e-ai-ctxmenu-${suffix}.db`;
    ensureSqliteDbFile(dbPath);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);

    await withConnectionCleanup(page, connectionName, async () => {
      const connectionPage = new ConnectionPage(page);
      await page.route("**/api/ai/chat/stream", async (route) => {
        const body = route.request().postDataJSON() as { message: string };
        await route.fulfill({
          status: 200,
          contentType: "application/x-ndjson",
          body: ndjson([done([message("explanation", `echo: ${body.message}`)])]),
        });
      });
      await clearActiveAiProfile(page);
      await connectionPage.goto();
      await connectionPage.waitForReady();
      await connectionPage.setupConnection(getDbConfig("sqlite", connectionName, dbPath));
      await openAssistant(page);
      const composer = page.getByPlaceholder(/ask anything/i);

      await test.step("Message menu copies the selected text", async () => {
        await send(page, "menu probe");
        const reply = page.getByText("echo: menu probe");
        await expect(reply).toBeVisible({ timeout: 15000 });
        // The <p> spans the row, so click on the first word, not the empty centre.
        const onWord = { position: { x: 12, y: 10 } };
        await reply.dblclick(onWord);
        await reply.click({ button: "right", ...onWord });
        await page.getByTestId("context-menu-item-copy").click();
        expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("echo");
      });

      await test.step("Composer menu pastes and selects all", async () => {
        await composer.click({ button: "right" });
        await page.getByTestId("context-menu-item-paste").click();
        await expect(composer).toHaveAttribute("data-composer-text", /echo/);
        await composer.click({ button: "right" });
        await page.getByTestId("context-menu-item-select-all").click();
        await composer.click({ button: "right" });
        await page.getByTestId("context-menu-item-cut").click();
        await expect(composer).toHaveAttribute("data-composer-text", "");
      });
    });
  });

  test("multiline composer text uses the full field width", async ({ page }, testInfo) => {
    const suffix = uniqueTestSuffix(testInfo);
    const connectionName = `ai-composer-wrap-${suffix}`;
    const dbPath = `/tmp/dbo-e2e-ai-composer-wrap-${suffix}.db`;
    ensureSqliteDbFile(dbPath);

    await withConnectionCleanup(page, connectionName, async () => {
      const connectionPage = new ConnectionPage(page);
      await clearActiveAiProfile(page);
      await connectionPage.goto();
      await connectionPage.waitForReady();
      await connectionPage.setupConnection(getDbConfig("sqlite", connectionName, dbPath));
      await openAssistant(page);

      const field = page.getByTestId("ai-composer-field");
      const composer = page.getByTestId("ai-chat-input");
      const chip = page.getByTestId("ai-context-target");

      await test.step("Shift+Enter starts the next line at the left edge of the composer", async () => {
        await composer.click();
        await page.keyboard.type("sdasd");
        await composer.press("Shift+Enter");
        await page.keyboard.type("asdasdasd");
        await expect(composer).toContainText("sdasd");
        await expect(composer).toContainText("asdasdasd");

        const fieldBox = await field.boundingBox();
        const inputBox = await composer.boundingBox();
        const chipBox = await chip.boundingBox();
        expect(fieldBox).not.toBeNull();
        expect(inputBox).not.toBeNull();
        expect(chipBox).not.toBeNull();
        expect(Math.abs(inputBox!.x - fieldBox!.x)).toBeLessThanOrEqual(1);
        expect(inputBox!.width).toBeGreaterThanOrEqual(fieldBox!.width - 1);
        expect(inputBox!.y).toBeGreaterThanOrEqual(chipBox!.y + chipBox!.height - 1);

        const lineStarts = await composer.evaluate((el) => {
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          const chars: { x: number; y: number }[] = [];
          while (walker.nextNode()) {
            const node = walker.currentNode;
            const value = node.textContent ?? "";
            for (let i = 0; i < value.length; i += 1) {
              if (value[i] === "\n" || value[i] === "\u200B") continue;
              const range = document.createRange();
              range.setStart(node, i);
              range.setEnd(node, i + 1);
              const rect = range.getBoundingClientRect();
              chars.push({ x: rect.x, y: rect.y });
            }
          }
          const first = chars[0];
          const next = chars.find((char) => first !== undefined && char.y > first.y + 4);
          return { firstX: first?.x, nextX: next?.x };
        });
        expect(lineStarts.firstX).toBeDefined();
        expect(lineStarts.nextX).toBeDefined();
        expect(Math.abs(lineStarts.nextX! - lineStarts.firstX!)).toBeLessThanOrEqual(1);
      });
    });
  });
});
