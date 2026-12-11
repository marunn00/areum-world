import { describe, expect, it } from "vitest";
// @ts-expect-error untyped runtime-neutral module
import { createMemoryStore, handleAgentHub, sha256 } from "../agentHub.mjs";

const BASE = "http://hub.test";
const APP_ORIGIN = "http://localhost:8003";

function makeHub() {
  const store = createMemoryStore();
  let ip = 0;
  const call = async (path: string, init: RequestInit & { token?: string; ip?: string } = {}) => {
    const headers = new Headers(init.headers);
    if (init.token) headers.set("Authorization", `Bearer ${init.token}`);
    if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    if (!headers.has("Origin")) headers.set("Origin", APP_ORIGIN);
    const res: Response = await handleAgentHub(new Request(BASE + path, { ...init, headers }), {
      store,
      env: {},
      clientIp: init.ip ?? `10.0.0.${ip++ % 3}`,
      maxInboxWaitS: 1,
    });
    return res;
  };
  const rpc = (token: string, method: string, params?: unknown, id: number | null = 1) =>
    call("/mcp", { method: "POST", token, body: JSON.stringify({ jsonrpc: "2.0", ...(id === null ? {} : { id }), method, params }) });
  return { store, call, rpc };
}

async function pair(hub: ReturnType<typeof makeHub>) {
  const created = await (await hub.call("/api/agent/households", { method: "POST", body: "{}" })).json();
  const { code } = await (await hub.call("/api/agent/link-code", { method: "POST", token: created.deviceToken })).json();
  const redeemed = await (await hub.call("/api/agent/link-code/redeem", { method: "POST", body: JSON.stringify({ code, agentName: "Test" }) })).json();
  return { deviceToken: created.deviceToken as string, agentToken: redeemed.agentToken as string, agentId: redeemed.agentId as string };
}

/** Plays the app: drains the inbox once and answers every command. */
async function answerInbox(hub: ReturnType<typeof makeHub>, deviceToken: string, summary = "done") {
  const { commands } = await (await hub.call("/api/agent/inbox?wait=1", { token: deviceToken })).json();
  for (const c of commands) {
    await hub.call("/api/agent/results", { method: "POST", token: deviceToken, body: JSON.stringify({ id: c.id, ok: true, summary: `${summary}:${c.tool}` }) });
  }
  return commands;
}

describe("agent hub", () => {
  it("delivers an MCP write command to the app and returns the app's answer to the agent", async () => {
    const hub = makeHub();
    const { deviceToken, agentToken } = await pair(hub);

    const init = await (await hub.rpc(agentToken, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } })).json();
    expect(init.result.protocolVersion).toBe("2025-06-18");
    expect((await hub.rpc(agentToken, "notifications/initialized", undefined, null)).status).toBe(202);

    const list = await (await hub.rpc(agentToken, "tools/list")).json();
    expect(list.result.tools.map((t: { name: string }) => t.name)).toContain("areum_run_command");

    const pending = hub.rpc(agentToken, "tools/call", { name: "areum_run_command", arguments: { text: "우유 다 먹었어" } });
    const delivered = await answerInbox(hub, deviceToken, "장보기 목록에 담았어요");
    expect(delivered).toHaveLength(1);
    expect(delivered[0]).toMatchObject({ tool: "run_command", args: { text: "우유 다 먹었어" }, agentName: "Test" });

    const out = await (await pending).json();
    expect(out.result.isError).toBeUndefined();
    expect(out.result.content[0].text).toBe("장보기 목록에 담았어요:run_command");
  });

  it("answers read tools from the app snapshot", async () => {
    const hub = makeHub();
    const { deviceToken, agentToken } = await pair(hub);
    const snap = {
      updatedAt: 1,
      region: { id: "11620", name: "서울 관악구" },
      recycleDays: ["화", "목"],
      recycleTime: "20:00",
      upcomingEvents: [{ id: "e1", summary: "저녁 약속", day: "2026-12-12", startTime: "19:00", endTime: "22:00" }],
      awayWindows: [],
      errands: [],
      shopping: [],
      recommendedDays: [{ day: "2026-12-15", score: 0.9 }],
    };
    expect((await hub.call("/api/agent/snapshot", { method: "PUT", token: deviceToken, body: JSON.stringify(snap) })).status).toBe(200);
    const sched = await (await hub.rpc(agentToken, "tools/call", { name: "areum_get_schedule", arguments: {} })).json();
    expect(sched.result.structuredContent.region.name).toBe("서울 관악구");
    expect(sched.result.content[0].text).toContain("2026-12-15");
    const events = await (await hub.rpc(agentToken, "tools/call", { name: "areum_list_calendar_events", arguments: { from: "2026-12-13" } })).json();
    expect(events.result.structuredContent.events).toHaveLength(0);
  });

  it("refuses a tool whose permission the user turned off without queueing it", async () => {
    const hub = makeHub();
    const { deviceToken, agentToken } = await pair(hub);
    await hub.call("/api/agent/household", { method: "PATCH", token: deviceToken, body: JSON.stringify({ scopes: { commands: false } }) });
    const off = await (await hub.rpc(agentToken, "tools/call", { name: "areum_run_command", arguments: { text: "건전지 버려야 해" } })).json();
    expect(off.result.isError).toBe(true);
    const { commands } = await (await hub.call("/api/agent/inbox", { token: deviceToken })).json();
    expect(commands).toHaveLength(0);
  }, 15_000);

  it("rejects missing, wrong and revoked tokens with an OAuth discovery hint", async () => {
    const hub = makeHub();
    const { deviceToken, agentToken, agentId } = await pair(hub);
    const anon = await hub.call("/mcp", { method: "POST", body: "{}" });
    expect(anon.status).toBe(401);
    expect(anon.headers.get("WWW-Authenticate")).toContain(`${BASE}/.well-known/oauth-protected-resource`);
    expect((await hub.rpc("areum_at_wrong", "tools/list")).status).toBe(401);
    expect((await hub.rpc(deviceToken, "tools/list")).status).toBe(401);
    await hub.call(`/api/agent/agents/${agentId}`, { method: "DELETE", token: deviceToken });
    expect((await hub.rpc(agentToken, "tools/list")).status).toBe(401);
  });

  it("never stores raw tokens", async () => {
    const hub = makeHub();
    const { deviceToken, agentToken } = await pair(hub);
    const dump = JSON.stringify(hub.store.dump());
    expect(dump).not.toContain(deviceToken);
    expect(dump).not.toContain(agentToken);
    expect(dump).toContain(await sha256(agentToken));
  });

  it("locks out an IP after repeated wrong codes, even when a right code follows", async () => {
    const hub = makeHub();
    const created = await (await hub.call("/api/agent/households", { method: "POST", body: "{}" })).json();
    const { code } = await (await hub.call("/api/agent/link-code", { method: "POST", token: created.deviceToken })).json();
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 10; i++) {
      const r = await hub.call("/api/agent/link-code/redeem", { method: "POST", ip: "9.9.9.9", body: JSON.stringify({ code: wrong }) });
      expect(r.status).toBe(400);
    }
    const locked = await hub.call("/api/agent/link-code/redeem", { method: "POST", ip: "9.9.9.9", body: JSON.stringify({ code }) });
    expect(locked.status).toBe(429);
  });

  it("completes OAuth 2.1 with PKCE and rejects a wrong verifier", async () => {
    const hub = makeHub();
    const created = await (await hub.call("/api/agent/households", { method: "POST", body: "{}" })).json();
    const meta = await (await hub.call("/.well-known/oauth-authorization-server")).json();
    expect(meta.code_challenge_methods_supported).toEqual(["S256"]);

    const redirect = "https://claude.ai/api/mcp/auth_callback";
    const reg = await (await hub.call("/oauth/register", { method: "POST", body: JSON.stringify({ client_name: "Claude", redirect_uris: [redirect] }) })).json();
    expect((await hub.call("/oauth/register", { method: "POST", body: JSON.stringify({ redirect_uris: ["http://evil.example/cb"] }) })).status).toBe(400);

    const verifier = "v".repeat(48);
    const challenge = await sha256(verifier);
    const q = new URLSearchParams({ response_type: "code", client_id: reg.client_id, redirect_uri: redirect, state: "s1", code_challenge: challenge, code_challenge_method: "S256" });
    const page = await hub.call(`/oauth/authorize?${q}`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Claude");

    const authorize = async () => {
      const { code } = await (await hub.call("/api/agent/link-code", { method: "POST", token: created.deviceToken })).json();
      const form = new URLSearchParams({ client_id: reg.client_id, redirect_uri: redirect, state: "s1", code_challenge: challenge, code_challenge_method: "S256", code });
      const res = await hub.call("/oauth/authorize", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form.toString() });
      expect(res.status).toBe(302);
      const loc = new URL(res.headers.get("Location")!);
      expect(loc.searchParams.get("state")).toBe("s1");
      return loc.searchParams.get("code")!;
    };
    const token = (code: string, code_verifier: string) =>
      hub.call("/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "authorization_code", code, code_verifier, client_id: reg.client_id, redirect_uri: redirect }).toString(),
      });

    expect((await token(await authorize(), "x".repeat(48))).status).toBe(400);

    const code = await authorize();
    const tokens = await (await token(code, verifier)).json();
    expect(tokens.token_type).toBe("Bearer");
    expect((await hub.rpc(tokens.access_token, "tools/list")).status).toBe(200);
    expect((await token(code, verifier)).status).toBe(400);

    const refreshed = await (
      await hub.call("/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: reg.client_id }).toString(),
      })
    ).json();
    expect((await hub.rpc(refreshed.access_token, "tools/list")).status).toBe(200);
    const household = await (await hub.call("/api/agent/household", { token: created.deviceToken })).json();
    expect(household.agents).toEqual([expect.objectContaining({ name: "Claude", kind: "oauth" })]);
  });

  it("only lets allowed web origins call the device API from a browser", async () => {
    const hub = makeHub();
    const ok = await hub.call("/api/agent/households", { method: "OPTIONS" });
    expect(ok.headers.get("Access-Control-Allow-Origin")).toBe(APP_ORIGIN);
    const evil = await hub.call("/api/agent/households", { method: "OPTIONS", headers: { Origin: "https://evil.example" } });
    expect(evil.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
});
