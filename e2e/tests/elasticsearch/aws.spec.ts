import { createHash, createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { nosql, apiUrl, headers, j } from "../../helpers/nosql";

const SECRET = "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY";
const TOKEN = "session+token/==";

/** AWS endpoints cannot be reached from a test, so a server checks the signature the way AWS documents it. */
test.describe("Elasticsearch AWS signature", () => {
  let server: Server;
  let url = "";
  const refused: string[] = [];

  test.beforeEach(async () => {
    refused.length = 0;
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const sha = (v: string | Buffer): string => createHash("sha256").update(v).digest("hex");
        const hmac = (key: string | Buffer, v: string): Buffer => createHmac("sha256", key).update(v).digest();
        const [path, query = ""] = (req.url ?? "").split("?");
        const auth = /Credential=([^/]+)\/(\d+)\/([^/]+)\/([^/]+)\/aws4_request, SignedHeaders=([^,]+), Signature=(\w+)/.exec(req.headers.authorization ?? "");
        const names = (auth?.[5] ?? "").split(";");
        const canonical = [
          req.method,
          path.split("/").map(encodeURIComponent).join("/"),
          query.split("&").sort().join("&"),
          ...names.map((n) => `${n}:${String(req.headers[n]).trim()}`),
          "",
          names.join(";"),
          sha(Buffer.concat(chunks)),
        ].join("\n");
        const date = String(req.headers["x-amz-date"]);
        const scope = `${date.slice(0, 8)}/eu-west-1/es/aws4_request`;
        const key = scope.split("/").reduce<string | Buffer>((k, part) => hmac(k, part), `AWS4${SECRET}`);
        const good = hmac(key, `AWS4-HMAC-SHA256\n${date}\n${scope}\n${sha(canonical)}`).toString("hex");
        const ok = auth?.[1] === "AKIDEXAMPLE" && auth[6] === good && names.includes("host") && names.includes("x-amz-security-token") && req.headers["x-amz-security-token"] === TOKEN;
        if (!ok) refused.push(`${req.method} ${req.url}`);
        res.writeHead(ok ? 200 : 403, { "content-type": "application/json" });
        res.end(JSON.stringify(ok ? { cluster_name: "aws", version: { number: "2.19.0", distribution: "opensearch" }, status: "green" } : { message: "The request signature we calculated does not match" }));
      });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  test.afterEach(() => new Promise<void>((done) => void server.close(() => done())));

  test("signs paths, queries and bodies, and keeps the secret out of the connection", async ({ page }) => {
    const options = { uri: url, authType: "aws", username: "AKIDEXAMPLE", password: `${SECRET}:${TOKEN}`, awsRegion: "eu-west-1" };
    const created = await page.request.post(`${apiUrl()}/connections`, {
      data: { name: `aws-${Date.now()}`, type: "opensearch", rememberPassword: true, options },
      headers,
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const text = await (await page.request.get(`${apiUrl()}/connections`, { headers })).text();
    expect(text).not.toContain(SECRET);
    const { id } = (JSON.parse(text) as { data: { id: number; name: string }[] }).data.find((c) => c.name.startsWith("aws-"))!;

    try {
      for (const input of ["GET /_cluster/health", "GET /a%2Cb%20c/_count?q=x%20y:1&a=%2Fz", 'POST /logs-*/_search\n{"query":{"match":{"a":"é"}}}']) {
        const res = await nosql(page, id, "x").cli(input);
        const { output } = await j(res);
        expect(output[0].status, input).toBe(200);
      }
      expect(refused).toEqual([]);

      const wrong = await page.request.post(`${apiUrl()}/connections/ping`, { data: { type: "opensearch", options: { ...options, password: "nope" } }, headers });
      expect(wrong.status()).toBe(400);
      const noRegion = await page.request.post(`${apiUrl()}/connections/ping`, { data: { type: "opensearch", options: { ...options, awsRegion: "" } }, headers });
      expect(noRegion.status()).toBe(400);
    } finally {
      await page.request.delete(`${apiUrl()}/connections/${id}`, { headers });
    }
  });
});
