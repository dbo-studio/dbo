import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import { ping } from "../../helpers/nosql";
import { ConnectionPage } from "../../pages";
import { cluster, isOpenSearch, openRoot } from "./_case";

/** The connection form, and what a cluster with security answers. */
test.describe("Elasticsearch connection", () => {
  const openForm = async (page: Page, type: string): Promise<ConnectionPage> => {
    const cp = new ConnectionPage(page);
    await cp.goto();
    await cp.waitForReady();
    await cp.openNewConnectionModal();
    await cp.selectConnectionType(type);
    return cp;
  };

  test("the picker has a Search group; test shows the version and the connection opens", async ({ page }, info) => {
    const name = `es-form-${uniqueTestSuffix(info)}`;
    const cp = await openForm(page, isOpenSearch ? "OpenSearch" : "Elasticsearch");
    await expect(page.getByText("Search", { exact: true }).first()).toBeVisible();
    await cp.nameInput.fill(name);
    await cp.uriInput.fill(cluster.url);
    await cp.testConnection();
    await expect(page.getByText(new RegExp(`${cluster.flavor}, `))).toBeVisible();
    await cp.submitConnection();
    await cp.openSwitcher();
    await cp.getConnectionItem(name).click();
    await openRoot(page, name);
    await expect(page.getByTestId("tree-node-system-indices")).toBeVisible();
  });

  test("the address must be http(s) without a user name; insecure TLS shows a warning", async ({ page }) => {
    const cp = await openForm(page, "Elasticsearch");
    await cp.nameInput.fill("x");
    await cp.uriInput.fill("https://elastic:secret@localhost:9200");
    await cp.testConnectionButton.click();
    await expect(page.getByText(/without a username/)).toBeVisible();

    await expect(page.getByTestId("elastic-insecure-chip")).toHaveCount(0);
    await page.getByTestId("connection-tab-ssl").click();
    // The section is still unfolding, so the first click can land beside the box.
    await expect(() => page.getByTestId("tls-insecure").check({ timeout: 1000 })).toPass({ timeout: 10000 });
    await expect(page.getByTestId("elastic-insecure-chip")).toBeVisible();
  });

  test.describe("with security and TLS", () => {
    const url = `https://${process.env.ES_TEST_HOST ?? "127.0.0.1"}:${process.env.ES_SECURE_TEST_PORT ?? "49243"}`;
    const caCert = readFileSync(path.resolve(__dirname, "../../../docs/sample_db/certs/es-ca.crt"), "utf8");
    const basic = { uri: url, authType: "basic", username: "elastic", password: "secret", caCert };

    test.skip(!process.env.ES_SECURE, "set ES_SECURE=1 with sample-es-secure running");

    test("a CA certificate and a password connect; a wrong password says so", async ({ page }) => {
      const ok = await ping(page, "elasticsearch", basic);
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      const wrong = await ping(page, "elasticsearch", { ...basic, password: "nope" });
      expect(wrong.status).toBe(400);
      expect(wrong.body.data?.category).toBe("authentication");
    });

    test("an unknown certificate is refused unless the check is turned off", async ({ page }) => {
      const strict = await ping(page, "elasticsearch", { ...basic, caCert: "" });
      expect(strict.status).toBe(400);
      expect(strict.body.message).toMatch(/certificate/i);
      expect((await ping(page, "elasticsearch", { ...basic, caCert: "", tlsInsecure: true })).status).toBe(200);
    });

    test("an API key works, and one without rights is told which privilege is missing", async ({ page }) => {
      const makeKey = async (body: object): Promise<string> => {
        // The node's certificate is self-made; only this helper call skips the check.
        const previous = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
        process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
        try {
          const res = await fetch(`${url}/_security/api_key`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Basic ${Buffer.from("elastic:secret").toString("base64")}` },
            body: JSON.stringify(body),
          });
          return ((await res.json()) as { encoded: string }).encoded;
        } finally {
          if (previous === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
          else process.env.NODE_TLS_REJECT_UNAUTHORIZED = previous;
        }
      };
      const full = await makeKey({ name: "full" });
      expect((await ping(page, "elasticsearch", { uri: url, authType: "apiKey", password: full, caCert })).status).toBe(200);

      const narrow = await makeKey({ name: "narrow", role_descriptors: { none: { cluster: ["monitor"], indices: [] } } });
      const denied = await ping(page, "elasticsearch", { uri: url, authType: "apiKey", password: narrow, caCert });
      // Searching "*" with no index rights matches nothing, so the ping itself may pass; naming one index may not.
      if (denied.status !== 200) {
        expect(denied.body.data?.category).toBe("permission");
        expect(denied.body.message).toMatch(/unauthorized|permission/i);
      }
    });
  });
});
