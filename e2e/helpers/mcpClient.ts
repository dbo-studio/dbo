import { expect, type APIRequestContext } from "@playwright/test";
import { apiUrl } from "./nosql";

type RpcResponse = {
  id?: number;
  result?: Record<string, unknown>;
  error?: { message: string };
  method?: string;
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

/**
 * A minimal streamable-HTTP MCP client for DBO's /api/mcp. With `answer`, it supports elicitation: DBO's question
 * to the user gets that text as the typed name.
 */
export class McpClient {
  private sessionId = "";
  private nextId = 1;

  constructor(
    private readonly token: string,
    private readonly answer?: string,
  ) {}

  async initialize(): Promise<void> {
    await this.rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: this.answer === undefined ? {} : { elicitation: {} },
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

  private async post(
    body: Record<string, unknown>,
  ): Promise<RpcResponse[]> {
    // fetch, not page.request: the reply streams, and DBO's question has to be answered before it ends.
    const res = await fetch(`${apiUrl()}/mcp`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
        ...(this.sessionId ? { "Mcp-Session-Id": this.sessionId } : {}),
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      throw new Error(`MCP ${res.status}: ${await res.text()}`);
    }
    this.sessionId = res.headers.get("mcp-session-id") ?? this.sessionId;

    if (!(res.headers.get("content-type") ?? "").includes("text/event-stream")) {
      const text = await res.text();
      return text.trim() ? [JSON.parse(text) as RpcResponse] : [];
    }

    const messages: RpcResponse[] = [];
    const decoder = new TextDecoder();
    let pending = "";
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      pending += decoder.decode(chunk, { stream: true });
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data:") || !line.slice(5).trim()) continue;
        const message = JSON.parse(line.slice(5)) as RpcResponse;
        messages.push(message);
        if (message.method === "elicitation/create") {
          await this.post({
            jsonrpc: "2.0",
            id: message.id,
            result: {
              action: "accept",
              content: { confirm_name: this.answer },
            },
          });
        }
      }
    }
    return messages;
  }
}
