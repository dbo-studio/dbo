#!/usr/bin/env node
// Stands in for the Claude Code CLI so e2e runs a real local agent turn:
// reads the prompt on stdin and the MCP config from --mcp-config, calls the tool the user
// names ("call <tool> {json args}") on DBO's per-run MCP server, and prints what it got back.
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const configPath = args[args.indexOf("--mcp-config") + 1];
const prompt = readFileSync(0, "utf8");

// DBO must start the CLI without its built-in tools (shell, files).
if (args[args.indexOf("--tools") + 1] !== "" || !args.includes("--tools")) {
  process.stderr.write("Fake agent: started with built-in tools.\n");
  process.exit(1);
}

const message = prompt.split("The user's message:").at(-1) ?? "";
const match = /call (\w+)\s*(\{.*\})?/s.exec(message);

if (!match) {
  process.stdout.write("Fake agent: nothing to call.\n");
  process.exit(0);
}

const { url, headers } = JSON.parse(readFileSync(configPath, "utf8")).mcpServers
  .dbo;
let id = 0;
const rpc = async (method, params) => {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      ...headers,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
  });
  const body = await res.json();
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result;
};

await rpc("initialize", {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "fake-agent", version: "1" },
});
const { tools } = await rpc("tools/list", {});
const name = match[1];
if (!tools.some((tool) => tool.name === name)) {
  process.stdout.write(`Fake agent: no tool ${name}.\n`);
  process.exit(0);
}
const result = await rpc("tools/call", {
  name,
  arguments: JSON.parse(match[2] ?? "{}"),
});
// Plain prose, so the answer stays one paragraph instead of a JSON block.
const text = (result.content ?? [])
  .map((item) => item.text ?? "")
  .join(" ")
  .replace(/[[\]{}"]/g, "")
  .replace(/\s+/g, " ");
// "slowly" keeps the turn streaming for a while after the tool answered.
if (message.includes("slowly")) {
  process.stdout.write("Fake agent is still writing.\n");
  await new Promise((resolve) => setTimeout(resolve, 6000));
}
process.stdout.write(
  `Fake agent used ${name}${result.isError ? " (error)" : ""}: ${text.slice(0, 300)}\n`,
);
