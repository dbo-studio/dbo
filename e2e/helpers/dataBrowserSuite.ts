import { expect, test, type Page, type TestInfo } from "@playwright/test";
import type { DbEngine } from "../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../fixtures/uniqueSuffix";
import { API_DB_TIMEOUT, apiRoute, waitForResponseDuring } from "./network";
import {
  cleanupDataBrowserSeed,
  dropDataBrowserTable,
  setupDataBrowserTable,
} from "./dataBrowser";
import { withConnectionCleanup } from "./safeCleanup";

/**
 * Same depth as PostgreSQL data-browser for every shipped engine.
 */
export function defineDataBrowserTests(engine: DbEngine): void {
  const label =
    engine === "postgresql"
      ? "PostgreSQL"
      : engine === "mysql"
        ? "MySQL"
        : engine === "mssql"
          ? "SQL Server"
          : engine === "clickhouse"
            ? "ClickHouse"
            : "SQLite";

  test.describe(`Data browser ${label}`, () => {
    async function withSeed(
      page: Page,
      testInfo: TestInfo,
      titleSlug: string,
      body: (
        seed: Awaited<ReturnType<typeof setupDataBrowserTable>>,
      ) => Promise<void>,
    ): Promise<void> {
      const suffix = uniqueTestSuffix(testInfo);
      const connectionName = `data-browser-${titleSlug}-${suffix}`;
      const tableName = `e2e_data_browser_${suffix}`;

      await withConnectionCleanup(page, connectionName, async () => {
        const seed = await setupDataBrowserTable(
          page,
          connectionName,
          tableName,
          engine,
        );
        try {
          await body(seed);
        } finally {
          await dropDataBrowserTable(page, connectionName, tableName, engine);
          await cleanupDataBrowserSeed(seed);
        }
      });
    }

    test("Open table from tree shows rows", async ({ page }, testInfo) => {
      await withSeed(page, testInfo, "open", async (seed) => {
        await test.step("Open table from object tree", async () => {
          await seed.dataBrowser.openTableFromTree(
            seed.treePath,
            seed.tableName,
          );
          await seed.dataGrid.waitForData("Alpha");
          await seed.dataGrid.expectCellVisible("Hotel");
        });
      });
    });

    test("Filter by name updates grid", async ({ page }, testInfo) => {
      await withSeed(page, testInfo, "filter", async (seed) => {
        await seed.dataBrowser.openTableFromTree(seed.treePath, seed.tableName);
        await seed.dataGrid.waitForData("Alpha");

        await test.step("Filter by name", async () => {
          await seed.dataBrowser.openFiltersPanel();
          await seed.dataBrowser.addFilter("name", "=", "Charlie");
          await seed.dataGrid.waitForData("Charlie");
          await seed.dataGrid.expectCellVisible("Charlie");
          await seed.dataGrid.expectCellHidden("Alpha");
          await seed.dataGrid.expectCellHidden("Hotel");
        });
      });
    });

    test("Sort DESC changes row order", async ({ page }, testInfo) => {
      await withSeed(page, testInfo, "sort", async (seed) => {
        await seed.dataBrowser.openTableFromTree(seed.treePath, seed.tableName);
        await seed.dataGrid.waitForData("Alpha");

        await test.step("Sort score DESC", async () => {
          await seed.dataBrowser.openSortsPanel();
          await seed.dataBrowser.addSort("score", "DESC");
          await seed.dataGrid.waitForData("Hotel");
          await expect(
            seed.dataGrid.grid.getByText("Hotel").first(),
          ).toBeVisible();
          await seed.dataGrid.expectCellVisible("Alpha");
        });
      });
    });

    test("Pagination page and limit", async ({ page }, testInfo) => {
      await withSeed(page, testInfo, "page", async (seed) => {
        await seed.dataBrowser.openTableFromTree(seed.treePath, seed.tableName);
        await seed.dataGrid.waitForData("Alpha");

        await test.step("Change page limit and go next", async () => {
          await seed.dataGrid.setPageLimit(5);
          await seed.dataGrid.waitForData();
          await expect(
            page.getByRole("button", { name: /next page/i }),
          ).toBeEnabled({ timeout: 10000 });
          await seed.dataGrid.goToNextPage();
          await seed.dataGrid.waitForData();
          await seed.dataGrid.expectCellVisible("Foxtrot");
          await seed.dataGrid.expectCellHidden("Alpha");
        });
      });
    });

    test("Toggle column visibility", async ({ page }, testInfo) => {
      await withSeed(page, testInfo, "cols", async (seed) => {
        await seed.dataBrowser.openTableFromTree(seed.treePath, seed.tableName);
        await seed.dataGrid.waitForData("Charlie");

        await test.step("Hide name column", async () => {
          await seed.dataBrowser.toggleColumnVisibility("name");
          await seed.dataGrid.expectCellHidden("Charlie");
          await seed.dataGrid.expectCellVisible("30");
        });

        await test.step("Show name column again", async () => {
          await seed.dataBrowser.toggleColumnVisibility("name");
          await seed.dataGrid.expectCellVisible("Charlie");
        });
      });
    });

    test("Inline Query filters rows", async ({ page }, testInfo) => {
      await withSeed(page, testInfo, "inline", async (seed) => {
        await seed.dataBrowser.openTableFromTree(seed.treePath, seed.tableName);
        await seed.dataGrid.waitForData("Alpha");

        await test.step("Run inline condition", async () => {
          await seed.dataBrowser.runInlineQuery("name = 'Charlie'");
          await seed.dataGrid.waitForData("Charlie");
          await seed.dataGrid.expectCellVisible("Charlie");
          await seed.dataGrid.expectCellHidden("Alpha");
        });
      });
    });

    test("Inline Query understands loose and combined conditions", async ({
      page,
    }, testInfo) => {
      await withSeed(page, testInfo, "inline-smart", async (seed) => {
        await seed.dataBrowser.openTableFromTree(seed.treePath, seed.tableName);
        await seed.dataGrid.waitForData("Alpha");

        await test.step("1=1 keeps every row", async () => {
          await seed.dataBrowser.runInlineQuery("1=1");
          await seed.dataGrid.expectDataRowCount(8);
          for (const name of [
            "Alpha",
            "Bravo",
            "Charlie",
            "Delta",
            "Echo",
            "Foxtrot",
            "Golf",
            "Hotel",
          ]) {
            await seed.dataGrid.expectCellVisible(name);
          }
        });

        await test.step("OR returns both matching rows", async () => {
          await seed.dataBrowser.runInlineQuery(
            "name = 'Alpha' OR name = 'Hotel'",
          );
          await seed.dataGrid.expectDataRowCount(2);
          await seed.dataGrid.expectCellVisible("Alpha");
          await seed.dataGrid.expectCellVisible("Hotel");
          await seed.dataGrid.expectCellHidden("Charlie");
        });

        await test.step("Parentheses change which rows AND keeps", async () => {
          await seed.dataBrowser.runInlineQuery(
            "(name = 'Alpha' OR name = 'Charlie') AND score = 30",
          );
          await seed.dataGrid.expectDataRowCount(1);
          await seed.dataGrid.expectCellVisible("Charlie");
          await seed.dataGrid.expectCellHidden("Alpha");
          await seed.dataGrid.expectCellHidden("Bravo");
        });

        await test.step("IN and AND combine", async () => {
          await seed.dataBrowser.runInlineQuery(
            "name IN ('Alpha','Charlie') AND score > 10",
          );
          await seed.dataGrid.expectDataRowCount(1);
          await seed.dataGrid.expectCellVisible("Charlie");
          await seed.dataGrid.expectCellHidden("Alpha");
        });

        await test.step("BETWEEN keeps the inclusive score range", async () => {
          await seed.dataBrowser.runInlineQuery("score BETWEEN 20 AND 40");
          await seed.dataGrid.expectDataRowCount(3);
          await seed.dataGrid.expectCellVisible("Bravo");
          await seed.dataGrid.expectCellVisible("Charlie");
          await seed.dataGrid.expectCellVisible("Delta");
          await seed.dataGrid.expectCellHidden("Alpha");
          await seed.dataGrid.expectCellHidden("Hotel");
        });

        await test.step("An unfinished condition says what is missing", async () => {
          await seed.dataBrowser.setInlineQuery("name =");
          await seed.dataBrowser.inlineQueryRunButton.click();
          await expect(page.getByTestId("query-error")).toContainText(
            "add a value after =",
          );
        });
      });
    });

    test("Inline Query suggests while typing and Enter runs it", async ({
      page,
    }, testInfo) => {
      await withSeed(page, testInfo, "inline-suggest", async (seed) => {
        await seed.dataBrowser.openTableFromTree(seed.treePath, seed.tableName);
        await seed.dataGrid.waitForData("Alpha");
        const suggestions = page.locator(".suggest-widget.visible");
        await seed.dataBrowser.inlineQueryEditor.click();

        await test.step("Columns, then operators", async () => {
          await page.keyboard.type("na", { delay: 60 });
          await expect(
            suggestions.getByRole("listitem", { name: /^name/ }),
          ).toBeVisible();
          await page.keyboard.press("Tab");
          await expect(
            suggestions.getByRole("listitem", { name: /^LIKE/ }),
          ).toBeVisible();
        });

        await test.step("The finished condition runs on Enter", async () => {
          await page.keyboard.type("= 'Charlie' ", { delay: 60 });
          await expect(
            suggestions.getByRole("listitem", { name: /^AND/ }),
          ).toBeVisible();
          await page.keyboard.press("Enter");
          await seed.dataGrid.expectDataRowCount(1);
          await seed.dataGrid.expectCellHidden("Alpha");
          await seed.dataGrid.expectCellVisible("Charlie");
        });
      });
    });

    test("Grid save shows the database error", async ({ page }, testInfo) => {
      test.skip(
        engine === "clickhouse",
        "ClickHouse does not enforce unique constraints",
      );

      await withSeed(page, testInfo, "save-driver-err", async (seed) => {
        await test.step("Add a unique constraint on name", async () => {
          await seed.sqlEditor.open();
          if (engine === "postgresql") {
            await seed.sqlEditor.selectContext("default", "public");
          } else if (engine === "mysql") {
            await seed.sqlEditor.selectContext("default");
          }
          await seed.sqlEditor.typeAndRun(
            `CREATE UNIQUE INDEX uq_${seed.tableName}_name ON ${seed.tableName} (name);`,
          );
        });

        await seed.dataBrowser.openTableFromTree(seed.treePath, seed.tableName);
        await seed.dataGrid.waitForData("Alpha");

        await test.step("Duplicate name is a driver error, not an internal error", async () => {
          await seed.dataGrid.editCell("Bravo", "Alpha");
          const response = await waitForResponseDuring(
            page,
            { path: apiRoute.queryUpdate.path, method: "POST" },
            () => seed.dataGrid.clickSave(),
            API_DB_TIMEOUT,
          );
          expect(response.status()).toBeGreaterThanOrEqual(400);
          expect(response.status()).toBeLessThan(500);
          const body = (await response.json()) as { message?: string };
          expect(body.message ?? "").toMatch(/unique|duplicate|constraint/i);
          await expect(
            page
              .locator("[data-sonner-toast]")
              .filter({
                hasText: /unique|duplicate|constraint/i,
              })
              .first(),
          ).toBeVisible();
          await expect(
            page.locator("[data-sonner-toast]").filter({
              hasText: /Internal server error/i,
            }),
          ).toHaveCount(0);
        });
      });
    });

    test("Unknown inline column returns the driver error", async ({
      page,
    }, testInfo) => {
      await withSeed(page, testInfo, "inline-miss", async (seed) => {
        await seed.dataBrowser.openTableFromTree(seed.treePath, seed.tableName);
        await seed.dataGrid.waitForData("Alpha");

        await test.step("Missing column is a driver error, not an internal error", async () => {
          const response = await waitForResponseDuring(
            page,
            { path: apiRoute.queryRun.path, method: "POST" },
            async () => {
              await seed.dataBrowser.setInlineQuery("not_a_column = 'x'");
              await seed.dataBrowser.inlineQueryRunButton.click();
            },
            API_DB_TIMEOUT,
          );
          expect(response.status()).toBe(200);
          const body = (await response.json()) as {
            data?: { error?: string; data?: Array<{ Message?: string }> };
          };
          expect(body.data?.error ?? "").toMatch(/not_a_column/i);
          await expect(
            page.getByTestId("query-error").getByText(/not_a_column/i),
          ).toBeVisible();
          await expect(page.getByTestId("data-grid")).toHaveCount(0);
          await expect(
            page.locator("[data-sonner-toast]").filter({
              hasText:
                /invalid inline query|Query failed|Internal server error/i,
            }),
          ).toHaveCount(0);
        });
      });
    });

    test("Inline query ignores a second submit while running", async ({
      page,
    }, testInfo) => {
      await withSeed(page, testInfo, "inline-lock", async (seed) => {
        await seed.dataBrowser.openTableFromTree(seed.treePath, seed.tableName);
        await seed.dataGrid.waitForData("Alpha");
        await seed.dataBrowser.setInlineQuery("name = 'Charlie'");

        let release = (): void => undefined;
        const held = new Promise<void>((resolve) => {
          release = resolve;
        });
        await page.route(/\/api\/query\/run/, async (route) => {
          await held;
          await route.continue().catch(() => undefined);
        });

        try {
          await test.step("Send and Enter do nothing until the query finishes", async () => {
            const running = page.waitForRequest(/\/api\/query\/run/);
            await seed.dataBrowser.inlineQueryRunButton.click();
            await running;
            await expect(seed.dataBrowser.inlineQueryRunButton).toBeDisabled();

            const second = page
              .waitForRequest(/\/api\/query\/run/, { timeout: 1500 })
              .then(() => true)
              .catch(() => false);
            await page
              .getByTestId("inline-query")
              .locator(".monaco-editor")
              .click();
            await page.keyboard.press("Enter");
            await seed.dataBrowser.inlineQueryRunButton.click({ force: true });
            expect(await second).toBe(false);
          });
          release();
          await seed.dataGrid.waitForData("Charlie");
          await seed.dataGrid.expectCellHidden("Alpha");
        } finally {
          release();
          await page.unroute(/\/api\/query\/run/);
        }
      });
    });

    test("Query Preview and Open editor", async ({ page }, testInfo) => {
      await withSeed(page, testInfo, "preview", async (seed) => {
        await seed.dataBrowser.openTableFromTree(seed.treePath, seed.tableName);
        await seed.dataGrid.waitForData("Alpha");
        await seed.dataGrid.refreshQuery();
        await seed.dataGrid.waitForData("Alpha");

        await test.step("Open query preview", async () => {
          await seed.dataBrowser.queryPreviewButton.click();
          const previewOpenEditor = page
            .locator('[aria-label="Open editor"]')
            .last();
          await expect(previewOpenEditor).toBeVisible({ timeout: 10000 });
          await expect(previewOpenEditor).toBeEnabled({ timeout: 15000 });
        });

        await test.step("Select all stays inside query preview", async () => {
          await seed.dataBrowser.expectQueryPreviewSelectAllStaysInside(
            seed.connectionName,
          );
        });

        await test.step("Open editor from preview", async () => {
          await page.locator('[aria-label="Open editor"]').last().click();
          await expect(
            page.getByRole("button", { name: "Run query" }),
          ).toBeVisible({ timeout: 15000 });
        });
      });
    });
  });
}
