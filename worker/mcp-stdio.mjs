#!/usr/bin/env node
/**
 * stdio MCP bridge for local agents (Claude Code, Cursor, Claude Desktop, Pickle desktop).
 * Forwards each JSON-RPC line to <backend>/mcp. Credentials come from ~/.areum/agent.json
 * (written by `npm run agent:connect`) or AREUM_BACKEND_URL / AREUM_AGENT_TOKEN.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

function loadConfig() {
  let file = {};
  try {
    file = JSON.parse(fs.readFileSync(path.join(os.homedir(), ".areum", "agent.json"), "utf8"));
  } catch {
    file = {};
  }
  return {
    backend: (process.env.AREUM_BACKEND_URL || file.backend || "http://127.0.0.1:8787").replace(/\/+$/, ""),
    token: process.env.AREUM_AGENT_TOKEN || file.agentToken || "",
  };
}

const write = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
const fail = (id, message) => write({ jsonrpc: "2.0", id: id ?? null, error: { code: -32000, message } });

async function forward(line) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    fail(null, "Parse error");
    return;
  }
  const id = Array.isArray(msg) ? null : msg.id;
  const { backend, token } = loadConfig();
  if (!token) {
    if (id !== undefined) fail(id, "아직 연결되지 않았어요. 아름다운 세상 앱에서 '자동으로 연결하기'를 눌러 주세요.");
    return;
  }
  try {
    const res = await fetch(`${backend}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}` },
      body: line,
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status === 202) return;
    if (res.status === 401) {
      if (id !== undefined) fail(id, "연결이 끊겨 있어요. 아름다운 세상 앱에서 다시 연결해 주세요.");
      return;
    }
    const text = await res.text();
    if (text) process.stdout.write(`${text.trim()}\n`);
  } catch {
    if (id !== undefined) fail(id, `아름다운 세상 연결 서버(${backend})가 꺼져 있어요. 앱 폴더에서 연결 서버를 켜 주세요.`);
  }
}

const rl = readline.createInterface({ input: process.stdin, terminal: false });
let chain = Promise.resolve();
rl.on("line", (line) => {
  if (!line.trim()) return;
  chain = chain.then(() => forward(line));
});
rl.on("close", () => {
  void chain.then(() => process.exit(0));
});
