import { createHmac } from "node:crypto";
import { expect, test } from "@playwright/test";
import { getDbConfig } from "../../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import {
  attachments,
  FakeMailbox,
  FakeWebhook,
  htmlBody,
} from "../../helpers/fakeMailbox";
import {
  ensureSqliteDbFile,
  removeSqliteDbFile,
} from "../../helpers/objectFormSqliteLifecycle";
import { withConnectionCleanup } from "../../helpers/safeCleanup";
import { BoardsPage, ConnectionPage, ObjectTreePage } from "../../pages";

type Sub = {
  id: number;
  nextRunAt: string;
  lastStatus: string;
  enabled: boolean;
};

/** Scheduled snapshots of a dashboard: email through SMTP settings, webhook with a signature, history, pause. */
test.describe("Dashboard subscriptions", () => {
  test("set up email and webhook schedules, send, fail, pause and run on time", async ({
    page,
  }, testInfo) => {
    test.setTimeout(240_000);
    const suffix = uniqueTestSuffix(testInfo).replace(/[^a-z0-9_]/gi, "_");
    const connectionName = `subs-${suffix}`;
    const dbPath = `/tmp/dbo-e2e-subs-${suffix}.db`;
    ensureSqliteDbFile(dbPath);

    const mailbox = new FakeMailbox();
    const smtpPort = await mailbox.start();
    const webhook = new FakeWebhook();
    const hookUrl = await webhook.start();

    try {
      await withConnectionCleanup(page, connectionName, async () => {
        const connectionPage = new ConnectionPage(page);
        const tree = new ObjectTreePage(page);
        const boards = new BoardsPage(page);

        await connectionPage.goto();
        await connectionPage.waitForReady();
        await connectionPage.setupConnection(
          getDbConfig("sqlite", connectionName, dbPath),
        );
        await tree.waitForTreeLoad();

        const connections = (await (
          await page.request.get("/api/connections")
        ).json()) as {
          data: Array<{ id: number; name: string }>;
        };
        const connectionId = connections.data.find(
          (item) => item.name === connectionName,
        )?.id as number;
        const reportName = `Totals ${suffix}`;
        const make = async (name: string, sql: string): Promise<number> =>
          (
            await (
              await page.request.post("/api/questions", {
                data: {
                  connectionId,
                  name,
                  sql,
                  chart: { type: "bar", x: "label", y: ["v"] },
                },
              })
            ).json()
          ).data.id;
        const good = await make(
          reportName,
          "SELECT 'a,b' AS label, 7 AS v UNION ALL SELECT '=SUM(1)', 8",
        );
        const broken = await make(
          `Broken ${suffix}`,
          "SELECT * FROM table_that_is_missing",
        );
        const boardName = `Digest ${suffix}`;
        const board = (
          await (
            await page.request.post("/api/dashboards", {
              data: { connectionId, name: boardName },
            })
          ).json()
        ).data.id;
        for (const questionId of [good, broken]) {
          await page.request.post(`/api/dashboards/${board}/cards`, {
            data: { questionId },
          });
        }

        const subs = async (): Promise<Sub[]> =>
          (
            (await (
              await page.request.get(`/api/dashboards/${board}/subscriptions`)
            ).json()) as { data: { items: Sub[] } }
          ).data.items;

        await page.reload();
        await tree.waitForTreeLoad();
        await boards.openItem(boardName);

        await test.step("Email cannot be scheduled before the mail account is set", async () => {
          const refused = await page.request.post(
            `/api/dashboards/${board}/subscriptions`,
            {
              data: {
                kind: "email",
                target: "ops@example.test",
                frequency: "daily",
                hour: 9,
                minute: 0,
              },
            },
          );
          expect(refused.status()).toBe(400);
          await page.getByTestId("dashboard-schedule").click();
          await expect(page.getByTestId("schedule-email-status")).toContainText(
            "not set up",
          );
        });

        await test.step("The mail account is saved without ever coming back out", async () => {
          await page.getByTestId("schedule-smtp-toggle").click();
          await page.getByTestId("smtp-host").fill("127.0.0.1");
          await page.getByTestId("smtp-port").fill(String(smtpPort));
          await page.getByTestId("smtp-username").fill("mailer");
          await page.getByTestId("smtp-password").fill("pw-secret");
          await page
            .getByTestId("smtp-fromAddress")
            .fill("DBO <reports@example.test>");
          await page.getByTestId("smtp-security-none").click();
          await page.getByTestId("smtp-save").click();
          await expect(page.getByTestId("schedule-email-status")).toContainText(
            "Email is set up",
          );

          const saved = await (
            await page.request.get("/api/subscriptions/smtp")
          ).text();
          expect(saved).toContain('"hasPassword":true');
          expect(saved).not.toContain("pw-secret");
        });

        await test.step("A daily email schedule shows its next run", async () => {
          await page
            .getByTestId("schedule-target")
            .fill("ops@example.test, lead@example.test");
          await page.getByTestId("schedule-time").fill("09:00");
          await page.getByTestId("schedule-create").click();
          const row = page.getByTestId("schedule-row");
          await expect(row).toHaveCount(1);
          await expect(row).toContainText("Every day at 09:00");

          const [sub] = await subs();
          const next = new Date(sub.nextRunAt);
          expect(next.getTime()).toBeGreaterThan(Date.now());
          expect(next.getTime()).toBeLessThanOrEqual(
            Date.now() + 24 * 60 * 60 * 1000 + 60_000,
          );
          expect(
            await page.evaluate(
              (iso) => new Date(iso).getHours(),
              sub.nextRunAt,
            ),
          ).toBe(9);
        });

        await test.step("Send now emails a CSV per report that ran and a summary", async () => {
          await page.getByTestId("schedule-run-now").click();
          await expect
            .poll(() => mailbox.mails.length, { timeout: 20_000 })
            .toBe(1);
          const mail = mailbox.mails[0];
          expect(mail.to.sort()).toEqual([
            "lead@example.test",
            "ops@example.test",
          ]);
          expect(mail.from).toBe("reports@example.test");
          expect(mail.login).toBe("\0mailer\0pw-secret");
          expect(mail.raw).toContain("Subject:");

          const files = attachments(mail.raw);
          expect(Object.keys(files)).toHaveLength(2);
          expect(mail.raw).toContain("image/png");
          expect(Object.values(files)[1]).toContain("PNG");
          const [name, csv] = Object.entries(files)[0];
          expect(name).toMatch(/^Totals_.*\.csv$/);
          // A comma stays inside its quotes; a cell that looks like a formula is kept as text.
          expect(csv).toBe('label,v\n"a,b",7\n\'=SUM(1),8\n');
          const html = htmlBody(mail.raw);
          expect(html).toContain(boardName);
          expect(html).toContain("could not be loaded");
        });

        await test.step("History records the run", async () => {
          await page.getByTestId("schedule-history-toggle").click();
          const run = page.getByTestId("schedule-run");
          await expect(run).toHaveCount(1);
          await expect(run).toHaveAttribute("data-status", "ok");
          await expect(run).toContainText("1 reports");
        });

        await test.step("A webhook gets signed JSON", async () => {
          await page.getByTestId("schedule-kind-webhook").click();
          await page.getByTestId("schedule-target").fill(hookUrl);
          await page.getByTestId("schedule-secret").fill("s3cret");
          await page.getByTestId("schedule-create").click();
          await expect(page.getByTestId("schedule-row")).toHaveCount(2);
          await page
            .getByTestId("schedule-row")
            .nth(1)
            .getByTestId("schedule-run-now")
            .click();
          await expect
            .poll(() => webhook.hooks.length, { timeout: 20_000 })
            .toBe(1);

          const { headers, body } = webhook.hooks[0];
          expect(headers["x-dbo-event"]).toBe("dashboard.snapshot");
          expect(headers["x-dbo-signature"]).toBe(
            `sha256=${createHmac("sha256", "s3cret").update(body).digest("hex")}`,
          );
          const payload = JSON.parse(body) as {
            dashboard: { name: string };
            cards: Array<{
              name: string;
              pngBase64?: string;
              rows?: Array<Record<string, unknown>>;
              error?: string;
            }>;
          };
          expect(payload.dashboard.name).toBe(boardName);
          expect(payload.cards[0].pngBase64).toMatch(/^iVBORw0KGgo/);
          expect(payload.cards[0].rows).toEqual([
            { label: "a,b", v: 7 },
            { label: "=SUM(1)", v: 8 },
          ]);
          // The failing report is named, with a generic message and never the query or the driver's words.
          expect(payload.cards[1].error).toBe(
            "this report could not be loaded",
          );
          expect(body).not.toContain("table_that_is_missing");
        });

        await test.step("A webhook that answers an error is a failed run, with the reason", async () => {
          webhook.status = 500;
          const row = page.getByTestId("schedule-row").nth(1);
          await row.getByTestId("schedule-run-now").click();
          await expect(row).toHaveAttribute("data-state", "failing", {
            timeout: 20_000,
          });
          await expect(row.getByTestId("schedule-last-error")).toContainText(
            "answered 500",
          );
          webhook.status = 200;
        });

        await test.step("Pause stops it and Resume brings it back", async () => {
          const row = page.getByTestId("schedule-row").nth(1);
          await row.getByTestId("schedule-toggle").click();
          await expect(row).toHaveAttribute("data-state", "paused");
          expect((await subs())[1].enabled).toBe(false);
          await row.getByTestId("schedule-toggle").click();
          await expect(row).not.toHaveAttribute("data-state", "paused");
        });

        await test.step("Bad input is refused", async () => {
          const bad = async (data: Record<string, unknown>): Promise<number> =>
            (
              await page.request.post(
                `/api/dashboards/${board}/subscriptions`,
                { data },
              )
            ).status();
          const base = { frequency: "daily", hour: 9, minute: 0 };
          expect(
            await bad({ ...base, kind: "email", target: "not an address" }),
          ).toBe(422);
          expect(
            await bad({
              ...base,
              kind: "webhook",
              target: "ftp://example.test/x",
            }),
          ).toBe(422);
          expect(
            await bad({ ...base, kind: "webhook", target: hookUrl, hour: 25 }),
          ).toBe(422);
          expect(
            await bad({
              ...base,
              kind: "webhook",
              target: hookUrl,
              timezone: "Mars/Base",
            }),
          ).toBe(422);
          expect(
            await bad({
              ...base,
              kind: "webhook",
              target: hookUrl,
              frequency: "minutely",
            }),
          ).toBe(422);
        });

        await test.step("The scheduler sends on time without being asked", async () => {
          const before = webhook.hooks.length;
          const now = new Date();
          const made = await page.request.post(
            `/api/dashboards/${board}/subscriptions`,
            {
              data: {
                kind: "webhook",
                target: hookUrl,
                frequency: "hourly",
                minute: (now.getUTCMinutes() + 1) % 60,
                hour: 0,
                timezone: "UTC",
              },
            },
          );
          const id = ((await made.json()) as { data: { id: number } }).data.id;
          await expect
            .poll(() => webhook.hooks.length, {
              timeout: 120_000,
              intervals: [2_000],
            })
            .toBeGreaterThan(before);

          const runs = (
            (await (
              await page.request.get(
                `/api/dashboards/${board}/subscriptions/${id}/runs`,
              )
            ).json()) as {
              data: Array<{ status: string; manual: boolean }>;
            }
          ).data;
          expect(runs).toHaveLength(1);
          expect(runs[0]).toMatchObject({ status: "ok", manual: false });
          // It moved on to the next hour, so it does not send twice.
          const after = (await subs()).find((item) => item.id === id) as Sub;
          expect(new Date(after.nextRunAt).getTime()).toBeGreaterThan(
            Date.now() + 30 * 60 * 1000,
          );
        });

        await test.step("Threshold, empty match and cooldown appear in alert history", async () => {
          const base = `/api/dashboards/${board}/subscriptions`;
          const cards = (
            await (
              await page.request.get("/api/dashboards", {
                params: { connectionId },
              })
            ).json()
          ).data.find((item: { id: number }) => item.id === board).cards;
          const before = webhook.hooks.length;
          for (const threshold of [20, 6]) {
            const res = await page.request.post(base, {
              data: {
                kind: "webhook",
                target: hookUrl,
                frequency: "daily",
                hour: 1,
                minute: 1,
                timezone: "UTC",
                enabled: false,
                alert: {
                  cardId: cards[0].id,
                  column: "v",
                  operator: "gt",
                  threshold,
                  cooldown: 60,
                },
              },
            });
            await expect(res).toBeOK();
            const id = (await res.json()).data.id;
            const run = async () =>
              (await (await page.request.post(`${base}/${id}/run`)).json()).data
                .status;
            expect(await run()).toBe(threshold === 6 ? "ok" : "skipped");
            expect(await run()).toBe("skipped");
            expect(
              (await (await page.request.get(`${base}/${id}/runs`)).json())
                .data,
            ).toHaveLength(2);
            await page.request.delete(`${base}/${id}`);
          }
          expect(webhook.hooks).toHaveLength(before + 1);
          expect(JSON.parse(webhook.hooks[before].body).cards).toHaveLength(1);
          const inbox = (
            await (await page.request.get("/api/notifications")).json()
          ).data.items;
          expect(
            inbox.filter(
              (item: { kind: string; body: string }) =>
                item.kind === "report_alert" &&
                item.body.includes("Dashboard " + board + " "),
            ),
          ).toHaveLength(1);
        });
        await test.step("Webhook images preserve the saved visualization, sort, limit and every selected series", async () => {
          const query =
            "WITH RECURSIVE seq(k) AS (VALUES(1) UNION ALL SELECT k+1 FROM seq WHERE k<16) SELECT k AS bucket, k%2 AS lane, k AS v, 17-k AS remaining, k*2 AS total,k*3 AS extra FROM seq";
          const charts = [
            {
              type: "number",
              format: "currency",
              currency: "EUR",
              decimals: 2,
            },
            { type: "trend" },
            { type: "row" },
            { type: "bar", stacked: true },
            { type: "combo" },
            { type: "area", stacked: true },
            { type: "pie" },
            { type: "funnel" },
            { type: "gauge", goal: 20 },
            { type: "scatter", size: "total" },
            { type: "pivot", group: "lane" },
            { type: "heatmap", group: "lane" },
            { type: "line" },
            { type: "line", limit: 12 },
            { type: "line", sort: "y-desc" },
            { type: "line", sort: "y-desc", limit: 1 },
            { type: "line", sort: "y-desc", limit: 1, format: "percent" },
            { type: "line", y: ["v", "remaining", "total"] },
            { type: "pivot", group: "bucket" },
          ];
          const snapshots = (
            await (
              await page.request.post("/api/dashboards", {
                data: { connectionId, name: "Snapshots " + suffix },
              })
            ).json()
          ).data.id;
          const endpoint = "/api/dashboards/" + snapshots;
          try {
            for (const [index, settings] of charts.entries()) {
              const y = ["line", "area", "row", "combo", "bar"].includes(
                settings.type,
              )
                ? ["v", "remaining", "total", "extra"]
                : ["v"];
              const saved = await page.request.post("/api/questions", {
                data: {
                  connectionId,
                  name: "Snapshot " + index,
                  sql: query,
                  chart: { x: "bucket", y, ...settings },
                },
              });
              await expect(saved).toBeOK();
              await expect(
                await page.request.post(endpoint + "/cards", {
                  data: { questionId: (await saved.json()).data.id },
                }),
              ).toBeOK();
            }
            const schedule = await page.request.post(
              endpoint + "/subscriptions",
              {
                data: {
                  kind: "webhook",
                  target: hookUrl,
                  frequency: "daily",
                  hour: 2,
                  minute: 0,
                  timezone: "UTC",
                  enabled: false,
                },
              },
            );
            await expect(schedule).toBeOK();
            const before = webhook.hooks.length;
            const run = await page.request.post(
              endpoint +
                "/subscriptions/" +
                (await schedule.json()).data.id +
                "/run",
            );
            await expect(run).toBeOK();
            expect((await run.json()).data.status).toBe("ok");
            const sent = JSON.parse(webhook.hooks[before].body).cards as Array<{
              pngBase64: string;
              rows: { v: number }[];
            }>;
            expect(sent).toHaveLength(charts.length);
            for (const card of sent) {
              expect(card.rows).toHaveLength(16);
              expect(card.rows[0].v).toBe(1);
              expect(card.pngBase64).toMatch(/^iVBORw0KGgo/);
            }
            const images = sent.map((c) => c.pngBase64);
            expect(new Set(images).size).toBe(images.length);
            // Decode in the browser and inspect the chart area without comparing antialiased text or metadata.
            const pixels = await page.evaluate(
              async (pngs) =>
                Promise.all(
                  pngs.map(async (data) => {
                    const img = new Image();
                    img.src = "data:image/png;base64," + data;
                    await img.decode();
                    const canvas = document.createElement("canvas");
                    canvas.width = img.width;
                    canvas.height = img.height;
                    const ctx = canvas.getContext("2d")!;
                    ctx.drawImage(img, 0, 0);
                    const strip = ctx.getImageData(
                      0,
                      Math.floor(img.height / 2),
                      img.width,
                      1,
                    ).data;
                    const colors = new Set<number>();
                    for (let i = 0; i < strip.length; i += 4)
                      colors.add(
                        (strip[i] << 16) | (strip[i + 1] << 8) | strip[i + 2],
                      );
                    ctx.clearRect(0, 0, img.width, 51);
                    return {
                      colors: colors.size,
                      width: img.width,
                      png: canvas.toDataURL(),
                    };
                  }),
                ),
              images,
            );
            expect(new Set(pixels.map((snapshot) => snapshot.png)).size).toBe(
              charts.length,
            );
            expect(pixels.at(-1)!.width).toBeGreaterThan(pixels[10].width);
            expect(pixels[0].colors).toBe(1);
            expect(pixels[6].colors).toBeGreaterThan(2);
            expect(pixels[8].colors).toBeGreaterThan(1);
          } finally {
            await page.request.delete(endpoint);
          }
        });
        await test.step("Chart images draw Persian labels instead of empty boxes", async () => {
          const persian = (
            await (await page.request.post("/api/dashboards", { data: { connectionId, name: "Persian " + suffix } })).json()
          ).data.id;
          try {
            // Same length, so without real letters both images would show the same boxes.
            for (const city of ["\u062a\u0647\u0631\u0627\u0646", "\u0634\u06cc\u0631\u0627\u0632"]) {
              const saved = await page.request.post("/api/questions", {
                data: { connectionId, name: "City", sql: `SELECT '${city}' AS city, 5 AS v`, chart: { type: "pie", x: "city", y: ["v"] } },
              });
              await page.request.post(`/api/dashboards/${persian}/cards`, { data: { questionId: (await saved.json()).data.id } });
            }
            const schedule = await page.request.post(`/api/dashboards/${persian}/subscriptions`, {
              data: { kind: "webhook", target: hookUrl, frequency: "daily", hour: 2, minute: 0, timezone: "UTC", enabled: false },
            });
            const before = webhook.hooks.length;
            await page.request.post(`/api/dashboards/${persian}/subscriptions/${(await schedule.json()).data.id}/run`);
            const images = (JSON.parse(webhook.hooks[before].body).cards as Array<{ pngBase64: string }>).map((card) => card.pngBase64);
            expect(images).toHaveLength(2);
            expect(images[0]).not.toBe(images[1]);
          } finally {
            await page.request.delete(`/api/dashboards/${persian}`);
          }
        });
        await test.step("Deleting the dashboard removes its schedules", async () => {
          await page.request.delete(`/api/dashboards/${board}`);
          expect(
            (
              await page.request.get(`/api/dashboards/${board}/subscriptions`)
            ).status(),
          ).toBe(404);
        });
      });
    } finally {
      await mailbox.stop();
      await webhook.stop();
      removeSqliteDbFile(dbPath);
    }
  });
});
