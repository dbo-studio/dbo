import http from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { getDbConfig } from "../../fixtures/dbConfigs";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import { ensureSqliteDbFile, removeSqliteDbFile } from "../../helpers/objectFormSqliteLifecycle";
import { withConnectionCleanup } from "../../helpers/safeCleanup";
import { BoardsPage, ConnectionPage, ObjectTreePage } from "../../pages";

/** Share links: a read-only page for visitors without a session, with expiry, password and revoke. */
test.describe("Dashboard share links", () => {
  test("create, protect, view as a visitor, expire and revoke a link", async ({ page, browser }, testInfo) => {
    test.setTimeout(120_000);
    const suffix = uniqueTestSuffix(testInfo).replace(/[^a-z0-9_]/gi, "_");
    const connectionName = `share-${suffix}`;
    const dbPath = `/tmp/dbo-e2e-share-${suffix}.db`;
    ensureSqliteDbFile(dbPath);
    const baseURL = testInfo.project.use.baseURL as string;

    try {
      await withConnectionCleanup(page, connectionName, async () => {
        const connectionPage = new ConnectionPage(page);
        const tree = new ObjectTreePage(page);
        const boards = new BoardsPage(page);

        await connectionPage.goto();
        await connectionPage.waitForReady();
        await connectionPage.setupConnection(getDbConfig("sqlite", connectionName, dbPath));
        await tree.waitForTreeLoad();

        const connections = (await (await page.request.get("/api/connections")).json()) as {
          data: Array<{ id: number; name: string }>;
        };
        const connectionId = connections.data.find((item) => item.name === connectionName)?.id as number;
        const secretSql = "SELECT 42 AS answer";
        const question = (
          await (
            await page.request.post("/api/questions", {
              data: { connectionId, name: `Answer ${suffix}`, sql: secretSql, chart: { type: "number", y: ["answer"] } },
            })
          ).json()
        ).data.id;
        const boardName = `Shared ${suffix}`;
        const board = (
          await (await page.request.post("/api/dashboards", { data: { connectionId, name: boardName } })).json()
        ).data.id;
        await page.request.post(`/api/dashboards/${board}/cards`, { data: { questionId: question } });

        await page.reload();
        await tree.waitForTreeLoad();
        await boards.openItem(boardName);

        let link = "";
        await test.step("The owner creates a password-protected link that expires tomorrow", async () => {
          await page.getByTestId("dashboard-share").click();
          // Actions sit in the modal footer, below the form, not inline with the fields.
          const form = await page.getByTestId("share-dialog").boundingBox();
          const create = await page.getByTestId("share-create").boundingBox();
          expect(create!.y).toBeGreaterThanOrEqual(form!.y + form!.height);
          await page.getByTestId("share-preset-1").click();
          await page.getByTestId("share-password").fill("open-sesame");
          await page.getByTestId("share-create").click();
          link = await page.getByTestId("share-link").inputValue();
          expect(link).toMatch(new RegExp(`^${baseURL}/share/[A-Za-z0-9_-]{43}$`));

          const row = page.getByTestId("share-row");
          await expect(row).toHaveCount(1);
          await expect(row).toHaveAttribute("data-status", "active");
          await expect(row).toContainText("Password");
        });

        const visitor = await browser.newContext({ baseURL });
        const shared = await visitor.newPage();

        await test.step("A visitor needs the password, and a wrong one is refused", async () => {
          const responses: string[] = [];
          shared.on("response", async (response) => {
            if (response.url().includes("/api/public/")) responses.push(await response.text().catch(() => ""));
          });
          await shared.goto(link);
          await expect(shared.getByTestId("shared-password")).toBeVisible();
          await shared.getByTestId("shared-password-input").fill("nope");
          await shared.getByTestId("shared-password-submit").click();
          await expect(shared.getByTestId("shared-password-error")).toBeVisible();

          await shared.getByTestId("shared-password-input").fill("open-sesame");
          await shared.getByTestId("shared-password-submit").click();
          await expect(shared.getByTestId("shared-dashboard-name")).toHaveText(boardName);
          await expect(shared.getByTestId("shared-card").getByTestId("ai-chart")).toContainText("42");
          // The visitor gets rows, never the query.
          expect(responses.join("")).not.toContain(secretSql);
          await expect(shared.getByTestId("shared-card")).not.toContainText("SELECT");
        });

        await test.step("The page offers no editing or sharing", async () => {
          // That the rest of the API is closed to visitors is checked with sign-in on: auth-dashboard-share.
          await expect(shared.getByTestId("dashboard-edit")).toHaveCount(0);
          await expect(shared.getByTestId("dashboard-share")).toHaveCount(0);
        });

        await test.step("The owner removes the password; the visitor then needs none", async () => {
          await page.getByTestId("share-edit").click();
          await page.getByTestId("share-edit-password-remove").click();
          await expect(page.getByTestId("share-row")).not.toContainText("Password");

          const fresh = await visitor.newPage();
          await fresh.goto(link);
          await expect(fresh.getByTestId("shared-dashboard-name")).toHaveText(boardName);
          await fresh.close();
        });

        await test.step("The owner sets an expiry date from the dialog", async () => {
          const next = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toLocaleDateString("sv");
          await page.getByTestId("share-edit-date").fill(next);
          await page.getByTestId("share-edit-save").click();
          await expect(page.getByTestId("share-row")).toContainText(
            new Date(`${next}T23:59:59`).toLocaleDateString(),
          );
        });

        await test.step("A link past its expiry stops working", async () => {
          const soon = new Date(Date.now() + 2_000).toISOString();
          const made = await page.request.post(`/api/dashboards/${board}/shares`, { data: { expiresAt: soon } });
          const token = ((await made.json()) as { data: { token: string } }).data.token;
          expect((await visitor.request.post(`/api/public/dashboards/${token}`, { data: {} })).status()).toBe(200);
          await page.waitForTimeout(2_500);
          expect((await visitor.request.post(`/api/public/dashboards/${token}`, { data: {} })).status()).toBe(404);

          const past = await page.request.post(`/api/dashboards/${board}/shares`, {
            data: { expiresAt: new Date(Date.now() - 1000).toISOString() },
          });
          expect(past.status()).toBe(422);
        });

        await test.step("Revoke turns the link off at once", async () => {
          await page.getByTestId("share-revoke").first().click();
          await expect(page.locator('[data-testid="share-row"][data-status="revoked"]').first()).toBeVisible();

          const gone = await visitor.newPage();
          await gone.goto(link);
          await expect(gone.getByText("This link is not available")).toBeVisible();
          await gone.close();
        });

        await test.step("Guessing tokens is rate limited and learns nothing", async () => {
          const statuses: number[] = [];
          for (let i = 0; i < 35; i += 1) {
            statuses.push((await visitor.request.post("/api/public/dashboards/not-a-real-token", { data: {} })).status());
          }
          expect(new Set(statuses.slice(0, 30))).toEqual(new Set([404]));
          expect(statuses.at(-1)).toBe(429);
        });

        await visitor.close();
      });
    } finally {
      removeSqliteDbFile(dbPath);
    }
  });

  test("viewer filters are opt in and bound, and every visit is logged", async ({ page, browser }, testInfo) => {
    test.setTimeout(120_000);
    const suffix = uniqueTestSuffix(testInfo).replace(/[^a-z0-9_]/gi, "_");
    const connectionName = `share-filters-${suffix}`;
    const dbPath = `/tmp/dbo-e2e-share-filters-${suffix}.db`;
    ensureSqliteDbFile(dbPath);
    const baseURL = testInfo.project.use.baseURL as string;

    try {
      await withConnectionCleanup(page, connectionName, async () => {
        const connectionPage = new ConnectionPage(page);
        const tree = new ObjectTreePage(page);

        await connectionPage.goto();
        await connectionPage.waitForReady();
        await connectionPage.setupConnection(getDbConfig("sqlite", connectionName, dbPath));
        await tree.waitForTreeLoad();

        const connections = (await (await page.request.get("/api/connections")).json()) as {
          data: Array<{ id: number; name: string }>;
        };
        const connectionId = connections.data.find((item) => item.name === connectionName)?.id as number;
        const question = (
          await (
            await page.request.post("/api/questions", {
              data: {
                connectionId,
                name: `Doubled ${suffix}`,
                sql: "SELECT {{n:number}} * 2 AS doubled",
                chart: { type: "number", y: ["doubled"] },
                params: { n: "5" },
              },
            })
          ).json()
        ).data.id;
        const boardName = `Filtered share ${suffix}`;
        const board = (
          await (await page.request.post("/api/dashboards", { data: { connectionId, name: boardName } })).json()
        ).data.id;
        await page.request.post(`/api/dashboards/${board}/cards`, { data: { questionId: question } });

        const visitor = await browser.newContext({ baseURL });
        const view = async (token: string, data: object = {}) => {
          const answer = await visitor.request.post(`/api/public/dashboards/${token}`, { data });
          return { status: answer.status(), body: (await answer.json()) as { data?: any } };
        };
        const makeLink = async (data: object): Promise<{ id: number; token: string }> =>
          ((await (await page.request.post(`/api/dashboards/${board}/shares`, { data })).json()) as { data: { id: number; token: string } }).data;

        await test.step("A link without filters ignores what a viewer sends", async () => {
          const link = await makeLink({});
          const answer = await view(link.token, { params: { n: "21" } });
          expect(answer.body.data.filters).toEqual([]);
          expect(JSON.stringify(answer.body.data.cards[0].result.rows)).toContain("10");
        });

        const open = await makeLink({ allowFilters: true });

        await test.step("A link that allows filters lists them and runs the viewer's values", async () => {
          const start = await view(open.token);
          expect(start.body.data.filters).toEqual([{ name: "n", type: "number", value: "5" }]);

          const changed = await view(open.token, { params: { n: "21" } });
          expect(JSON.stringify(changed.body.data.cards[0].result.rows)).toContain("42");
        });

        await test.step("A value that is not a number is refused as data, with no query in the answer", async () => {
          const bad = await view(open.token, { params: { n: "1 OR 1=1" } });
          expect(bad.status).toBe(200);
          expect(bad.body.data.cards[0].error).toBe("this report could not be loaded");
          expect(JSON.stringify(bad.body)).not.toContain("SELECT");
        });

        await test.step("The shared page shows the filter and reruns on a new value", async () => {
          const shared = await visitor.newPage();
          await shared.goto(`/share/${open.token}`);
          await expect(shared.getByTestId("shared-filters")).toBeVisible();
          await expect(shared.getByTestId("param-n")).toHaveValue("5");
          await expect(shared.getByTestId("shared-card").getByTestId("ai-chart")).toContainText("10");
          await shared.getByTestId("param-n").fill("21");
          await shared.getByTestId("param-n").press("Enter");
          await expect(shared.getByTestId("shared-card").getByTestId("ai-chart")).toContainText("42");
          await expect.poll(()=>new URL(shared.url()).searchParams.get("filter.n")).toBe("21");
          await shared.reload();
          await expect(shared.getByTestId("param-n")).toHaveValue("21");
          await expect(shared.getByTestId("shared-card").getByTestId("ai-chart")).toContainText("42");
          await shared.close();
        });

        await test.step("A public input can target different parameter names without overriding unmapped cards", async () => {
          const pin = async (param: string, value: string) => {
            const created = await page.request.post("/api/questions", {
              data: {
                connectionId, name: `Mapped ${param} ${suffix}`, sql: `SELECT {{${param}:number}} AS result`,
                chart: { type: "number", y: ["result"] }, params: { [param]: value },
              },
            });
            const questionId = (await created.json()).data.id;
            const result = await page.request.post(`/api/dashboards/${board}/cards`, { data: { questionId } });
            return (await result.json()).data.cards;
          };
          await pin("quantity", "3");
          const cards = await pin("units", "88");
          const definition = {
            name: "units", type: "number", default: "6", required: true,
            targets: [{cardId:cards[0].id,param:"n"}, {cardId:cards[1].id,param:"quantity"}],
          };
          const configure = (filters: typeof definition[]) =>
            page.request.put(`/api/dashboards/${board}/filters`, {data:{filters}});
          expect((await configure([{...definition, targets:[{cardId:0,param:"n"}]}])).status()).toBe(400);
          expect((await configure([definition])).ok()).toBeTruthy();
          const link = await makeLink({allowFilters:true});
          const initial = (await view(link.token)).body.data;
          expect(initial.filters).toEqual([{name:"units",type:"number",required:true,value:"6"}]);
          expect(initial.cards[0].result.rows[0].doubled).toBe(12);
          const changed = (await view(link.token, {params:{units:"21", n:"999"}})).body.data;
          expect(changed.cards[0].result.rows[0].doubled).toBe(42);
          expect(changed.cards[1].result.rows[0].result).toBe(21);
          expect(changed.cards[2].result.rows[0].result).toBe(88);
          const copied = await page.request.post(`/api/dashboards/${board}/duplicate`);
          const clone = (await copied.json()).data;
          expect(clone.filters[0].targets).toEqual([
            {cardId:clone.cards[0].id,param:"n"},{cardId:clone.cards[1].id,param:"quantity"},
          ]);
        });

        await test.step("Signed embeds lock the dashboard values, expire and can be revoked", async () => {
          const signed = await makeLink({
            embed: true,
            expiresAt: new Date(Date.now() + 600000).toISOString(),
            locked: { units: "11" },
          });
          expect(signed.token.split(".")).toHaveLength(3);
          const response = await view(signed.token, { params: { units: "200" } });
          expect(response.body.data.filters).toEqual([]);
          expect(response.body.data.cards[0].result.rows[0].doubled).toBe(22);
          expect((await view(signed.token + "x")).status).toBe(404);

          await test.step("Only a site in APP_EMBED_ORIGINS can frame it, and an ordinary link never", async () => {
            // The API serves these pages with their real headers; the Vite dev server does not.
            const api = new URL(process.env.PLAYWRIGHT_API_URL as string).origin;
            const site = http.createServer((req, res) => {
              res.setHeader("Content-Type", "text/html");
              res.end(`<iframe src="${api}/share/${req.url?.slice(1)}"></iframe>`);
            });
            await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
            const port = (site.address() as AddressInfo).port;
            const host = await visitor.newPage();
            const framed = async (name: string, token: string, url: string): Promise<void> => {
              await host.goto(`http://${name}.localhost:${port}/${token}`);
              await expect.poll(() => host.frames()[1]?.url()).toBe(url);
            };
            const blocked = "chrome-error://chromewebdata/";
            try {
              await framed("embed", signed.token, `${api}/share/${signed.token}`);
              await framed("other", signed.token, blocked);
              await framed("embed", open.token, blocked);
              const app = await visitor.request.get(`${api}/`);
              expect(app.headers()["x-frame-options"]).toBe("SAMEORIGIN");
            } finally {
              await host.close();
              site.close();
            }
          });

          await page.request.delete(`/api/dashboards/${board}/shares/${signed.id}`);
          expect((await view(signed.token)).status).toBe(404);
        });
        await test.step("A later expiry keeps an embed that is already out working", async () => {
          const expiry = Date.now() + 4000;
          const signed = await makeLink({ embed: true, expiresAt: new Date(expiry).toISOString(), locked: { units: "11" } });
          const longer = await page.request.patch(`/api/dashboards/${board}/shares/${signed.id}`, {
            data: { expiresAt: new Date(Date.now() + 600000).toISOString() },
          });
          await expect(longer).toBeOK();
          await expect.poll(() => Date.now() > expiry, { timeout: 10_000 }).toBe(true);
          expect((await view(signed.token)).status).toBe(200);
          await page.request.delete(`/api/dashboards/${board}/shares/${signed.id}`);
        });
        await test.step("Every visit is in the link's log, with how it went", async () => {
          const locked = await makeLink({ password: "pw-1234" });
          await view(locked.token);
          await view(locked.token, { password: "wrong" });
          await view(locked.token, { password: "pw-1234" });
          const visits = (
            (await (await page.request.get(`/api/dashboards/${board}/shares/${locked.id}/visits`)).json()) as {
              data: Array<{ outcome: string; ip: string }>;
            }
          ).data;
          expect(visits.map((visit) => visit.outcome)).toEqual(["ok", "wrong_password", "password_required"]);
          expect(visits[0].ip).not.toBe("");
        });

        await test.step("Only explicitly exposed field names resolve for a password holder", async () => {
          for (const query of [
            "CREATE TABLE regions(name TEXT)",
            "INSERT INTO regions VALUES ('East'),('East'),('West')",
          ]) {
            await expect(await page.request.post("/api/query/raw", { data: { connectionId, query } })).toBeOK();
          }
          const q = await page.request.post("/api/questions", {
            data: {
              connectionId,
              name: "Object types",
              sql: "SELECT count(*) AS n FROM regions WHERE {{object:field=regions.name}}",
              chart: { type: "number", y: ["n"] },
            },
          });
          await expect(q).toBeOK();
          const bid = (
            await (await page.request.post("/api/dashboards", { data: { connectionId, name: "Dropdowns" } })).json()
          ).data.id;
          await expect(
            await page.request.post(`/api/dashboards/${bid}/cards`, { data: { questionId: (await q.json()).data.id } }),
          ).toBeOK();
          const make = async (allowFilters: boolean, allowValues: boolean) =>
            (
              await (
                await page.request.post(`/api/dashboards/${bid}/shares`, {
                  data: { allowFilters, allowValues, password: "viewer" },
                })
              ).json()
            ).data;
          const lookup = async (token: string, name = "object", password = "viewer") =>
            visitor.request.post(`/api/public/dashboards/${token}/values`, {
              data: { name, password, field: "users.email" },
            });
          for (const link of [await make(false, true), await make(true, false)])
            expect((await lookup(link.token)).status()).toBe(404);
          const link = await make(true, true);
          expect((await lookup(link.token, "object", "bad")).status()).toBe(401);
          expect((await lookup(link.token, "users.email")).status()).toBe(404);
          const values = await lookup(link.token);
          await expect(values).toBeOK();
          expect((await values.json()).data).toEqual(["East", "West"]);
          expect((await view(link.token, { password: "viewer" })).body.data.filters[0].lookup).toBe(true);
          const publicPage = await visitor.newPage();
          await publicPage.goto("/share/" + link.token);
          await publicPage.getByTestId("shared-password-input").fill("viewer");
          await publicPage.getByTestId("shared-password-submit").click();
          await publicPage.getByTestId("param-object").getByRole("combobox").click();
          await publicPage.getByRole("option", { name: "West", exact: true }).click();
          await expect(publicPage.getByTestId("shared-card").getByTestId("ai-chart")).toContainText("1");
          await publicPage.close();
          await page.request.delete(`/api/dashboards/${bid}/shares/${link.id}`);
          expect((await lookup(link.token)).status()).toBe(404);
        });
        await page.reload();
        await tree.waitForTreeLoad();

        await test.step("The owner turns filters on and reads the log in the dialog", async () => {
          await new BoardsPage(page).openItem(boardName);
          await page.getByTestId("dashboard-share").click();
          await page.getByTestId("share-visits-toggle").first().click();
          await expect(page.getByTestId("share-visit").first()).toBeVisible();
          await page.getByTestId("share-allow-filters").check();
          await page.getByTestId("share-create").click();
          await expect(page.getByText("Filters open").first()).toBeVisible();
        });

        await visitor.close();
      });
    } finally {
      removeSqliteDbFile(dbPath);
    }
  });
});
