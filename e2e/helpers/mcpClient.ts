import { expect, type APIRequestContext } from "@playwright/test";

type RpcResponse = {
  id?: number;
  result?: Record<string, unknown>;
  error?: { message: string };
};

export type McpToolResult = { text: string; isError: boolean };

/** Turns the DBO MCP server on and returns its bearer token. */
export const enableMcp = async (
  request: APIRequestContext,
): Promise<string> => {
  const res = await request.post("/api/mcp/update", {
    data: { enabled: true },
  });
  expect(res.ok(), await res.text()).toBeTruthy();
  return ((await res.json()) as { data: { token: string } }).data.token;
};

export const disableMcp = async (request: APIRequestContext): Promise<void> => {
  await request.post("/api/mcp/update", { data: { enabled: false } });
};

/** A minimal streamable-HTTP MCP client for DBO's /api/mcp, with no elicitation support. */
export class McpClient {
  private sessionId = "";
  private nextId = 1;

  constructor(
    private readonly request: APIRequestContext,
    private readonly token: string,
  ) {}

  async initialize(): Promise<void> {
    await this.rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "dbo-e2e", version: "1.0.0" },
    });
    await this.post({ jsonrpc: "2.0", method: "notifications/initialized" });
  }

  async listTools(): Promise<
    Array<{ name: string; annotations?: Record<string, unknown> }>
  > {
    const result = await this.rpc("tools/list", {});
    return result.tools as Array<{
      name: string;
      annotations?: Record<string, unknown>;
    }>;
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
  ): Promise<McpToolResult> {
    const result = await this.rpc("tools/call", { name, arguments: args });
    const content = result.content as Array<{ text?: string }>;
    return {
      text: content.map((part) => part.text ?? "").join(""),
      isError: Boolean(result.isError),
    };
  }

  private async rpc(
    method: string,
    params: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const id = this.nextId++;
    const messages = await this.post({ jsonrpc: "2.0", id, method, params });
    const reply = messages.find((message) => message.id === id);
    if (!reply?.result) {
      throw new Error(`${method}: ${reply?.error?.message ?? "no reply"}`);
    }
    return reply.result;
  }

  private async post(body: Record<string, unknown>): Promise<RpcResponse[]> {
    const res = await this.request.post("/api/mcp", {
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
        ...(this.sessionId ? { "Mcp-Session-Id": this.sessionId } : {}),
      },
      data: body,
    });
    expect(res.status(), await res.text()).toBeLessThan(300);
    this.sessionId = res.headers()["mcp-session-id"] ?? this.sessionId;

    const text = await res.text();
    if (!text.trim()) {
      return [];
    }
    if (!(res.headers()["content-type"] ?? "").includes("text/event-stream")) {
      return [JSON.parse(text) as RpcResponse];
    }
    return text
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => JSON.parse(line.slice(5)) as RpcResponse);
  }
}
