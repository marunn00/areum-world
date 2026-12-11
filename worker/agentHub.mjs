/**
 * Agent hub: MCP server (Streamable HTTP), OAuth 2.1 sign-in for remote agents,
 * and a command inbox the web app drains. Runtime-neutral (Node 18+ / Cloudflare Workers):
 * only Web Crypto, fetch, Request and Response are used. Secrets are stored as SHA-256 hashes.
 */

const enc = new TextEncoder();
const MIN = 60_000;
const LINK_CODE_TTL_MS = 10 * MIN;
const COMMAND_TTL_MS = 24 * 60 * MIN;
const REDELIVER_MS = 2 * MIN;
const ACCESS_TTL_S = 3600;
const REFRESH_TTL_S = 30 * 24 * 3600;
const RESULT_WAIT_MS = 8000;
const MAX_BODY = 64 * 1024;
const FAIL_LIMIT_PER_IP = 10;
const FAIL_LIMIT_GLOBAL = 100;
const FAIL_WINDOW_S = 15 * 60;
const HOUSEHOLD_LIMIT_PER_IP = 20;
const ONLINE_MS = 45_000;
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const DEFAULT_ORIGINS = [
  "https://marunn00.github.io",
  "http://localhost:8003",
  "http://127.0.0.1:8003",
  "http://localhost:4173",
  "http://127.0.0.1:4173",
  "http://localhost:4174",
  "http://127.0.0.1:4174",
  "app://areum",
];
const SCOPES = ["read", "calendar", "commands"];

/* ───────── crypto helpers ───────── */

function b64url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function randomToken(prefix) {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return prefix + b64url(b);
}

export async function sha256(text) {
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text))));
}

function randomCode() {
  const b = new Uint32Array(1);
  crypto.getRandomValues(b);
  return String(b[0] % 1_000_000).padStart(6, "0");
}

function shortId(prefix) {
  return randomToken(prefix).slice(0, prefix.length + 12);
}

/* ───────── stores ───────── */

/** In-memory store with TTL; `onChange` lets the Node server persist to disk. */
export function createMemoryStore(initial = {}, onChange = () => {}) {
  const data = new Map(Object.entries(initial));
  const alive = (rec) => rec && (!rec.exp || rec.exp > Date.now());
  return {
    async get(key) {
      const rec = data.get(key);
      if (!alive(rec)) {
        if (rec) data.delete(key);
        return null;
      }
      return structuredClone(rec.v);
    },
    async put(key, value, ttlSec) {
      data.set(key, { v: structuredClone(value), exp: ttlSec ? Date.now() + ttlSec * 1000 : 0 });
      onChange();
    },
    async delete(key) {
      data.delete(key);
      onChange();
    },
    dump() {
      const out = {};
      for (const [k, rec] of data) if (alive(rec)) out[k] = rec;
      return out;
    },
  };
}

/** Cloudflare KV adapter (KV requires TTL >= 60s). */
export function createKvStore(kv) {
  return {
    async get(key) {
      const raw = await kv.get(key);
      return raw ? JSON.parse(raw) : null;
    },
    async put(key, value, ttlSec) {
      await kv.put(key, JSON.stringify(value), ttlSec ? { expirationTtl: Math.max(60, Math.ceil(ttlSec)) } : undefined);
    },
    async delete(key) {
      await kv.delete(key);
    },
  };
}

/* ───────── http helpers ───────── */

function allowedOrigins(env) {
  const raw = env?.ALLOWED_ORIGINS;
  return raw ? raw.split(",").map((s) => s.trim()).filter(Boolean) : DEFAULT_ORIGINS;
}

function corsFor(req, env, open = false) {
  const origin = req.headers.get("Origin");
  const h = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, Mcp-Protocol-Version, Mcp-Session-Id",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
  if (open) h["Access-Control-Allow-Origin"] = "*";
  else if (origin && allowedOrigins(env).includes(origin)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}

function json(data, status, cors, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors, ...extra },
  });
}

async function readBody(req) {
  const text = await req.text();
  if (text.length > MAX_BODY) throw new HubError(413, "payload_too_large", "요청이 너무 커요.");
  return text;
}

async function readJson(req) {
  const text = await readBody(req);
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HubError(400, "invalid_json", "JSON 형식이 아니에요.");
  }
}

class HubError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function bearer(req) {
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.get("Authorization") || "");
  return m ? m[1] : null;
}

function baseUrlOf(req, env) {
  if (env?.PUBLIC_BASE_URL) return env.PUBLIC_BASE_URL.replace(/\/+$/, "");
  return new URL(req.url).origin;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cleanName(raw, fallback) {
  const s = String(raw ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 40);
  return s || fallback;
}

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/* ───────── rate limiting ───────── */

async function bump(store, key, ttlSec) {
  const n = ((await store.get(key)) ?? 0) + 1;
  await store.put(key, n, ttlSec);
  return n;
}

async function guardFailures(store, ip) {
  const [mine, all] = await Promise.all([store.get(`fail:ip:${ip}`), store.get("fail:global")]);
  if ((mine ?? 0) >= FAIL_LIMIT_PER_IP || (all ?? 0) >= FAIL_LIMIT_GLOBAL) {
    throw new HubError(429, "too_many_attempts", "잘못된 코드가 너무 많이 입력됐어요. 15분 뒤에 다시 시도해 주세요.");
  }
}

async function recordFailure(store, ip) {
  await Promise.all([bump(store, `fail:ip:${ip}`, FAIL_WINDOW_S), bump(store, "fail:global", FAIL_WINDOW_S)]);
}

/* ───────── households, devices, agents ───────── */

function publicHousehold(hh) {
  return {
    householdId: hh.id,
    approvalMode: hh.approvalMode,
    scopes: hh.scopes,
    agents: hh.agents.map(({ id, name, kind, createdAt, lastUsedAt }) => ({ id, name, kind, createdAt, lastUsedAt })),
    deviceLastSeen: hh.deviceLastSeen,
  };
}

export function deviceCorsHeaders(req, env) {
  return corsFor(req, env, false);
}

export async function verifyDeviceHousehold(store, req) {
  return deviceHousehold(store, req);
}

export async function verifyStoredAgentToken(store, householdId, agentToken) {
  if (!agentToken) return null;
  const rec = await store.get(`tok:${await sha256(agentToken)}`);
  if (!rec || rec.householdId !== householdId) return null;
  const hh = await store.get(`hh:${householdId}`);
  const agent = hh?.agents.find((a) => a.id === rec.agentId);
  return agent ? { hh, agent } : null;
}

export async function ensureLocalDeviceAgent(store, hh, agentName, existingToken = "") {
  const active = await verifyStoredAgentToken(store, hh.id, existingToken);
  if (active) {
    if (agentName && !active.agent.name.includes(agentName) && active.agent.name !== "내 컴퓨터 AI") {
      active.agent.name = "내 컴퓨터 AI";
      await store.put(`hh:${active.hh.id}`, active.hh);
    }
    return { agentId: active.agent.id, agentToken: existingToken, household: publicHousehold(active.hh), reused: true };
  }
  const agent = await addAgent(store, hh, cleanName(agentName, "내 컴퓨터 AI"), "token");
  const agentToken = await issueAgentToken(store, hh.id, agent.id, "areum_at_");
  return { agentId: agent.id, agentToken, household: publicHousehold(hh), reused: false };
}

async function deviceHousehold(store, req) {
  const token = bearer(req);
  if (!token) throw new HubError(401, "unauthorized", "기기 인증이 필요해요.");
  const hhId = await store.get(`dev:${await sha256(token)}`);
  const hh = hhId ? await store.get(`hh:${hhId}`) : null;
  if (!hh) throw new HubError(401, "unauthorized", "연결 정보가 만료됐어요. 앱에서 다시 연결해 주세요.");
  return hh;
}

async function agentContext(store, req) {
  const token = bearer(req);
  if (!token) return null;
  const rec = await store.get(`tok:${await sha256(token)}`);
  if (!rec) return null;
  const hh = await store.get(`hh:${rec.householdId}`);
  const agent = hh?.agents.find((a) => a.id === rec.agentId);
  if (!hh || !agent) return null;
  if (!agent.lastUsedAt || Date.now() - agent.lastUsedAt > MIN) {
    agent.lastUsedAt = Date.now();
    await store.put(`hh:${hh.id}`, hh);
  }
  return { hh, agent };
}

async function addAgent(store, hh, name, kind) {
  const agent = { id: shortId("ag_"), name, kind, createdAt: Date.now(), lastUsedAt: null };
  hh.agents.push(agent);
  await store.put(`hh:${hh.id}`, hh);
  return agent;
}

async function issueAgentToken(store, hhId, agentId, prefix, ttlSec, extra = {}) {
  const token = randomToken(prefix);
  await store.put(`tok:${await sha256(token)}`, { householdId: hhId, agentId, ...extra }, ttlSec);
  return token;
}

/** Consumes a link code; returns the household or throws. */
async function consumeLinkCode(store, code, ip) {
  await guardFailures(store, ip);
  const clean = String(code ?? "").replace(/\D/g, "");
  const rec = /^\d{6}$/.test(clean) ? await store.get(`lc:${clean}`) : null;
  if (!rec || rec.expiresAt < Date.now()) {
    await recordFailure(store, ip);
    throw new HubError(400, "invalid_code", "연결 코드가 맞지 않거나 만료됐어요. 앱에서 새 코드를 받아 주세요.");
  }
  await store.delete(`lc:${clean}`);
  const hh = await store.get(`hh:${rec.householdId}`);
  if (!hh) throw new HubError(400, "invalid_code", "연결 코드가 가리키는 기기를 찾지 못했어요.");
  return hh;
}

/* ───────── inbox ───────── */

async function loadInbox(store, hhId) {
  const list = (await store.get(`inbox:${hhId}`)) ?? [];
  const now = Date.now();
  return list.filter((c) => now - c.createdAt < COMMAND_TTL_MS);
}

async function enqueue(store, hh, agent, tool, args) {
  const cmd = { id: shortId("cmd_"), tool, args, agentName: agent.name, createdAt: Date.now(), deliveredAt: null };
  const list = await loadInbox(store, hh.id);
  list.push(cmd);
  await store.put(`inbox:${hh.id}`, list.slice(-100), COMMAND_TTL_MS / 1000);
  return cmd;
}

async function takeDeliverable(store, hhId) {
  const list = await loadInbox(store, hhId);
  const now = Date.now();
  const out = list.filter((c) => !c.deliveredAt || now - c.deliveredAt > REDELIVER_MS);
  if (out.length) {
    for (const c of out) c.deliveredAt = now;
    await store.put(`inbox:${hhId}`, list, COMMAND_TTL_MS / 1000);
  }
  return out.map(({ id, tool, args, agentName, createdAt }) => ({ id, tool, args, agentName, createdAt }));
}

async function waitResult(store, id, ms) {
  const until = Date.now() + ms;
  for (;;) {
    const res = await store.get(`res:${id}`);
    if (res || Date.now() >= until) return res;
    await sleep(350);
  }
}

/* ───────── snapshot validation ───────── */

function sanitizeSnapshot(raw) {
  const arr = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
  const str = (v, n = 80) => (typeof v === "string" ? v.slice(0, n) : "");
  const num = (v) => (Number.isFinite(v) ? v : 0);
  return {
    updatedAt: num(raw.updatedAt) || Date.now(),
    receivedAt: Date.now(),
    region: raw.region && typeof raw.region === "object" ? { id: str(raw.region.id, 20), name: str(raw.region.name) } : null,
    recycleDays: arr(raw.recycleDays, 7).map((d) => str(d, 4)),
    recycleTime: raw.recycleTime ? str(raw.recycleTime, 20) : null,
    upcomingEvents: arr(raw.upcomingEvents, 60).map((e) => ({
      id: str(e?.id, 120),
      summary: str(e?.summary, 120),
      day: str(e?.day, 10),
      startTime: str(e?.startTime, 5),
      endTime: str(e?.endTime, 5),
    })),
    awayWindows: arr(raw.awayWindows, 60).map((w) => ({ day: str(w?.day, 10), startMin: num(w?.startMin), endMin: num(w?.endMin) })),
    errands: arr(raw.errands, 50).map((i) => ({ id: str(i?.id, 60), label: str(i?.label) })),
    shopping: arr(raw.shopping, 50).map((i) => ({ id: str(i?.id, 60), label: str(i?.label) })),
    recommendedDays: arr(raw.recommendedDays, 60).map((d) => ({ day: str(d?.day, 10), score: num(d?.score) })),
  };
}

/* ───────── dropoffs (Overpass) ───────── */

export async function overpassDropoffs(lat, lon, radius, fetchImpl = fetch) {
  const r = Math.min(2500, Math.max(300, Number(radius) || 1000));
  const q = `[out:json][timeout:6];(node["amenity"="recycling"](around:${r},${lat},${lon});way["amenity"="recycling"](around:${r},${lat},${lon}););out center 20;`;
  const upstream = await fetchImpl("https://overpass-api.de/api/interpreter", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
    body: `data=${encodeURIComponent(q)}`,
    signal: AbortSignal.timeout(7000),
  });
  if (!upstream.ok) throw new Error(`Overpass ${upstream.status}`);
  const raw = await upstream.json();
  return (raw.elements || []).slice(0, 20).map((el) => ({
    id: `osm_${el.id}`,
    name: el.tags?.name || el.tags?.operator || "주변 재활용 수거함",
    lat: el.lat ?? el.center?.lat ?? lat,
    lon: el.lon ?? el.center?.lon ?? lon,
    accepts: Object.keys(el.tags || {})
      .filter((k) => k.startsWith("recycling:") && el.tags?.[k] === "yes")
      .map((k) => k.replace("recycling:", "")),
  }));
}

/* ───────── MCP tools ───────── */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const TOOLS = [
  {
    name: "areum_status",
    scope: "read",
    title: "앱 연결 상태",
    description: "Areum recycling app connection status: whether the user's app is online, region, pending agent commands, and granted scopes.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "areum_get_schedule",
    scope: "read",
    title: "배출 일정 보기",
    description: "The user's recycling drop-off schedule: region, collection weekdays and time, away windows, recommended drop-off days (score 0-1), errands and shopping list.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "areum_list_calendar_events",
    scope: "read",
    title: "캘린더 일정 보기",
    description: "Upcoming calendar events the user synced into the app (next 14 days).",
    inputSchema: {
      type: "object",
      properties: { from: { type: "string", description: "YYYY-MM-DD inclusive" }, to: { type: "string", description: "YYYY-MM-DD inclusive" } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "areum_how_to_sort",
    scope: "read",
    title: "버리는 법 묻기",
    description: "Ask the app how to dispose of an item under the user's local rules (Korean item name works best, e.g. '아이스팩', '건전지').",
    inputSchema: { type: "object", properties: { item: { type: "string", minLength: 1, maxLength: 60 } }, required: ["item"], additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "areum_find_dropoffs",
    scope: "read",
    title: "주변 수거함 찾기",
    description: "Find nearby recycling drop-off points (OpenStreetMap) around a coordinate.",
    inputSchema: {
      type: "object",
      properties: {
        lat: { type: "number", minimum: -90, maximum: 90 },
        lon: { type: "number", minimum: -180, maximum: 180 },
        radius: { type: "number", minimum: 300, maximum: 2500, description: "meters, default 1000" },
      },
      required: ["lat", "lon"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "areum_add_calendar_event",
    scope: "calendar",
    title: "일정 추가",
    description: "Add an event to the user's app calendar; the app treats it as time away from home and reschedules drop-off reminders.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", minLength: 1, maxLength: 80 },
        date: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
        start: { type: "string", pattern: "^\\d{2}:\\d{2}$" },
        end: { type: "string", pattern: "^\\d{2}:\\d{2}$" },
        note: { type: "string", maxLength: 200 },
      },
      required: ["title", "date", "start", "end"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  },
  {
    name: "areum_run_command",
    scope: "commands",
    title: "한 줄 명령",
    description:
      "Run a one-line Korean instruction in the app, exactly as the user would type it. Examples: '내일 저녁 7시부터 10시까지 약속', '건전지 버려야 해', '우유 다 먹었어', '관악구로 이사했어'. Every run can be undone.",
    inputSchema: { type: "object", properties: { text: { type: "string", minLength: 1, maxLength: 200 } }, required: ["text"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: "areum_undo_last",
    scope: "commands",
    title: "방금 일 되돌리기",
    description: "Undo the most recent undoable action in the app.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
  {
    name: "areum_get_command_result",
    scope: "read",
    title: "명령 결과 확인",
    description: "Check the result of a command that was queued earlier (e.g. while the app was closed or awaiting the user's approval).",
    inputSchema: { type: "object", properties: { commandId: { type: "string" } }, required: ["commandId"], additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
];

const textResult = (text, structured, isError = false) => ({
  content: [{ type: "text", text }],
  ...(structured ? { structuredContent: structured } : {}),
  ...(isError ? { isError: true } : {}),
});

function scopeHint(scope) {
  const label = { read: "읽기", calendar: "캘린더", commands: "명령" }[scope];
  return `The user has turned off the '${label}' permission for agents. Ask them to enable it in the app: 홈 → 에이전트 연결 → 권한.`;
}

async function runInboxTool(store, hh, agent, tool, args) {
  const cmd = await enqueue(store, hh, agent, tool, args);
  const res = await waitResult(store, cmd.id, RESULT_WAIT_MS);
  if (res) return textResult(res.summary, { commandId: cmd.id, status: res.ok ? "done" : "failed", ...(res.data ? { data: res.data } : {}) }, !res.ok);
  const online = Date.now() - (hh.deviceLastSeen || 0) < ONLINE_MS;
  const why =
    hh.approvalMode === "confirm" && online
      ? "Waiting for the user to approve it in the app."
      : online
        ? "The app has not answered yet."
        : "The user's app is closed; it runs automatically the next time the app opens.";
  return textResult(`Queued (commandId ${cmd.id}). ${why} Use areum_get_command_result to check later.`, { commandId: cmd.id, status: "queued" });
}

async function callTool(store, ctx, name, args) {
  const { hh, agent } = ctx;
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new RpcError(-32602, `Unknown tool: ${name}`);
  if (!hh.scopes[tool.scope]) return textResult(scopeHint(tool.scope), null, true);
  const a = args && typeof args === "object" ? args : {};
  const snap = await store.get(`snap:${hh.id}`);
  const stale = snap ? Math.round((Date.now() - snap.receivedAt) / 60000) : null;
  const staleNote = snap ? `(app data as of ${stale} min ago)` : "(the app has not shared data yet; ask the user to open the app once)";

  switch (name) {
    case "areum_status": {
      const inbox = await loadInbox(store, hh.id);
      const online = Date.now() - (hh.deviceLastSeen || 0) < ONLINE_MS;
      const data = {
        appOnline: online,
        approvalMode: hh.approvalMode,
        scopes: hh.scopes,
        region: snap?.region ?? null,
        pendingCommands: inbox.length,
        snapshotAgeMinutes: stale,
      };
      return textResult(
        `App ${online ? "online" : "offline"}; region ${snap?.region?.name ?? "not set"}; ${inbox.length} pending command(s); approval mode ${hh.approvalMode}.`,
        data
      );
    }
    case "areum_get_schedule": {
      if (!snap) return textResult(staleNote, null, true);
      const { region, recycleDays, recycleTime, awayWindows, recommendedDays, errands, shopping } = snap;
      const top = [...recommendedDays].sort((x, y) => y.score - x.score).slice(0, 3).map((d) => d.day);
      return textResult(
        `${region?.name ?? "Region not set"}: collection ${recycleDays.join("·") || "unknown"} ${recycleTime ?? ""}. Best drop-off days: ${top.join(", ") || "none"}. ${staleNote}`,
        { region, recycleDays, recycleTime, awayWindows, recommendedDays, errands, shopping }
      );
    }
    case "areum_list_calendar_events": {
      if (!snap) return textResult(staleNote, null, true);
      const from = DATE_RE.test(a.from ?? "") ? a.from : "0000-00-00";
      const to = DATE_RE.test(a.to ?? "") ? a.to : "9999-99-99";
      const events = snap.upcomingEvents.filter((e) => e.day >= from && e.day <= to);
      const lines = events.map((e) => `${e.day} ${e.startTime}-${e.endTime} ${e.summary}`);
      return textResult(lines.length ? `${lines.join("\n")}\n${staleNote}` : `No events. ${staleNote}`, { events });
    }
    case "areum_find_dropoffs": {
      const lat = Number(a.lat);
      const lon = Number(a.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new RpcError(-32602, "lat/lon required");
      try {
        const items = await overpassDropoffs(lat, lon, a.radius);
        const lines = items.map((i) => `${i.name} (${i.lat.toFixed(5)}, ${i.lon.toFixed(5)})${i.accepts.length ? ` · ${i.accepts.join(", ")}` : ""}`);
        return textResult(lines.length ? lines.join("\n") : "No mapped drop-off points nearby.", { items });
      } catch {
        return textResult("Drop-off lookup failed (OpenStreetMap unavailable). Try again later.", null, true);
      }
    }
    case "areum_how_to_sort": {
      const item = String(a.item ?? "").trim().slice(0, 60);
      if (!item) throw new RpcError(-32602, "item required");
      return runInboxTool(store, hh, agent, "how_to_sort", { item });
    }
    case "areum_add_calendar_event": {
      const title = String(a.title ?? "").trim().slice(0, 80);
      if (!title || !DATE_RE.test(a.date ?? "") || !TIME_RE.test(a.start ?? "") || !TIME_RE.test(a.end ?? "") || a.end <= a.start) {
        throw new RpcError(-32602, "title, date (YYYY-MM-DD), start and end (HH:MM, end after start) are required");
      }
      const note = a.note ? String(a.note).slice(0, 200) : undefined;
      return runInboxTool(store, hh, agent, "add_calendar_event", { title, date: a.date, start: a.start, end: a.end, ...(note ? { note } : {}) });
    }
    case "areum_run_command": {
      const text = String(a.text ?? "").trim().slice(0, 200);
      if (!text) throw new RpcError(-32602, "text required");
      return runInboxTool(store, hh, agent, "run_command", { text });
    }
    case "areum_undo_last":
      return runInboxTool(store, hh, agent, "undo_last", {});
    case "areum_get_command_result": {
      const id = String(a.commandId ?? "");
      const res = id ? await store.get(`res:${id}`) : null;
      if (res) return textResult(res.summary, { commandId: id, status: res.ok ? "done" : "failed", ...(res.data ? { data: res.data } : {}) }, !res.ok);
      const pending = (await loadInbox(store, hh.id)).some((c) => c.id === id);
      return textResult(pending ? "Still waiting for the app." : "Unknown or expired command id.", { commandId: id, status: pending ? "queued" : "unknown" });
    }
  }
  throw new RpcError(-32602, `Unknown tool: ${name}`);
}

class RpcError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

async function handleRpc(store, ctx, msg) {
  const { id, method, params } = msg ?? {};
  const isNotification = id === undefined || id === null;
  try {
    if (msg?.jsonrpc !== "2.0" || typeof method !== "string") throw new RpcError(-32600, "Invalid Request");
    let result;
    switch (method) {
      case "initialize": {
        const requested = params?.protocolVersion;
        result = {
          protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[1],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "areum-recycling", title: "아름다운 세상 · 분리배출", version: "3.2.0" },
          instructions:
            "Tools for the user's Korean recycling companion app. Read tools answer from the app's latest shared data; write tools are delivered to the user's app and are undoable. Prefer areum_run_command for natural Korean requests.",
        };
        break;
      }
      case "ping":
        result = {};
        break;
      case "tools/list":
        result = {
          tools: TOOLS.map(({ scope, ...t }) => ({
            ...t,
            description: ctx.hh.scopes[scope] ? t.description : `${t.description} (currently disabled by the user)`,
          })),
        };
        break;
      case "tools/call":
        result = await callTool(store, ctx, params?.name, params?.arguments);
        break;
      case "resources/list":
        result = { resources: [] };
        break;
      case "prompts/list":
        result = { prompts: [] };
        break;
      default:
        if (method.startsWith("notifications/")) return null;
        throw new RpcError(-32601, `Method not found: ${method}`);
    }
    return isNotification ? null : { jsonrpc: "2.0", id, result };
  } catch (err) {
    if (isNotification) return null;
    const code = err instanceof RpcError ? err.code : -32603;
    return { jsonrpc: "2.0", id, error: { code, message: err instanceof RpcError ? err.message : "Internal error" } };
  }
}

async function handleMcp(req, store, env) {
  const cors = corsFor(req, env, true);
  const base = baseUrlOf(req, env);
  const ctx = await agentContext(store, req);
  if (!ctx) {
    return json({ error: "unauthorized", error_description: "Sign in with the code shown in the Areum app." }, 401, cors, {
      "WWW-Authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"`,
    });
  }
  if (req.method === "GET") return new Response(null, { status: 405, headers: { ...cors, Allow: "POST" } });
  if (req.method === "DELETE") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return new Response(null, { status: 405, headers: cors });
  let body;
  try {
    body = JSON.parse(await readBody(req));
  } catch (err) {
    if (err instanceof HubError) throw err;
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400, cors);
  }
  const batch = Array.isArray(body);
  const replies = (await Promise.all((batch ? body : [body]).map((m) => handleRpc(store, ctx, m)))).filter(Boolean);
  if (!replies.length) return new Response(null, { status: 202, headers: cors });
  return json(batch ? replies : replies[0], 200, cors);
}

/* ───────── OAuth 2.1 ───────── */

function isAllowedRedirect(uri) {
  try {
    const u = new URL(uri);
    if (u.hash) return false;
    if (u.protocol === "https:") return true;
    return u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  } catch {
    return false;
  }
}

async function resolveClient(store, clientId) {
  if (!clientId) return null;
  const registered = await store.get(`client:${clientId}`);
  if (registered) return registered;
  if (!/^https:\/\//.test(clientId)) return null;
  const cached = await store.get(`cimd:${clientId}`);
  if (cached) return cached;
  try {
    const r = await fetch(clientId, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(4000) });
    if (!r.ok) return null;
    const doc = await r.json();
    if (doc.client_id !== clientId || !Array.isArray(doc.redirect_uris)) return null;
    const client = { client_name: cleanName(doc.client_name, new URL(clientId).host), redirect_uris: doc.redirect_uris.filter(isAllowedRedirect) };
    await store.put(`cimd:${clientId}`, client, 3600);
    return client;
  } catch {
    return null;
  }
}

function authorizePage({ params, client, error }) {
  const host = (() => {
    try {
      return new URL(params.redirect_uri).host;
    } catch {
      return "";
    }
  })();
  const hidden = ["client_id", "redirect_uri", "state", "code_challenge", "code_challenge_method", "scope", "resource"]
    .map((k) => `<input type="hidden" name="${k}" value="${escapeHtml(params[k] ?? "")}">`)
    .join("");
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>아름다운 세상 · 에이전트 연결</title>
<style>
:root{color-scheme:light;--ink:#2b2420;--soft:#7a6c62;--line:#eadfd6;--accent:#e9875e;--bg:#fbf8f5}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);font:16px/1.5 -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Pretendard",sans-serif;color:var(--ink)}
.card{width:min(420px,92vw);background:#fff;border:1px solid var(--line);border-radius:24px;padding:32px 28px;box-shadow:0 1px 2px rgba(60,40,20,.04),0 18px 48px -24px rgba(60,40,20,.18)}
.mark{width:44px;height:44px;border-radius:14px;background:linear-gradient(145deg,#ffe9c7,#f6c3a3);display:grid;place-items:center;font-size:22px;margin-bottom:18px}
h1{font-size:21px;margin:0 0 6px;letter-spacing:-.01em}p{margin:0 0 18px;color:var(--soft);font-size:14.5px}
.who{display:flex;gap:10px;align-items:center;padding:12px 14px;border:1px solid var(--line);border-radius:14px;margin-bottom:20px;font-size:14px}
.who b{font-weight:600}.who span{color:var(--soft)}
label{display:block;font-size:13px;color:var(--soft);margin-bottom:8px}
input[name=code]{width:100%;font:600 28px/1 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.42em;text-align:center;padding:14px 10px;border:1.5px solid var(--line);border-radius:14px;outline:none;transition:border-color .15s}
input[name=code]:focus{border-color:var(--accent)}
.err{color:#c0462b;font-size:13.5px;margin:10px 0 0}
ul{margin:18px 0 22px;padding:0;list-style:none;font-size:13.5px;color:var(--soft)}li{padding:3px 0}li:before{content:"·";margin-right:8px;color:var(--accent)}
button{width:100%;border:0;border-radius:14px;padding:14px;font:600 15.5px/1 inherit;background:var(--ink);color:#fff;cursor:pointer}
button:focus-visible{outline:3px solid #f6c3a3;outline-offset:2px}
small{display:block;text-align:center;margin-top:14px;color:var(--soft);font-size:12px}
</style></head><body><form class="card" method="post" action="/oauth/authorize">
<div class="mark" aria-hidden="true">🗑️</div>
<h1>에이전트를 연결할까요?</h1>
<p>앱의 <b>홈 → 에이전트 연결</b>에 보이는 6자리 코드를 입력하면 연결돼요.</p>
<div class="who"><b>${escapeHtml(client.client_name || "에이전트")}</b><span>${escapeHtml(host)}</span></div>
<label for="code">앱 화면의 숫자 6자리</label>
<input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9\\s·\\-]{6,12}" maxlength="12" placeholder="123456" required autofocus aria-describedby="perm">
${error ? `<p class="err" role="alert">${escapeHtml(error)}</p>` : ""}
<ul id="perm"><li>배출 날짜·달력 일정 읽기</li><li>일정 넣기, 심부름 실행 (앱에서 언제든 되돌리기·끊기 가능)</li></ul>
${hidden}<button type="submit">네, 연결할게요</button><small>숫자는 10분 동안 한 번만 쓸 수 있어요. 공백이나 점이 섞여도 괜찮아요.</small></form></body></html>`;
}

function htmlResponse(body, status = 200) {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https: http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
    },
  });
}

async function handleAuthorize(req, store, ip) {
  const url = new URL(req.url);
  const params = req.method === "POST" ? Object.fromEntries(new URLSearchParams(await readBody(req))) : Object.fromEntries(url.searchParams);
  const client = await resolveClient(store, params.client_id);
  if (!client) return htmlResponse("<p>등록되지 않은 클라이언트예요.</p>", 400);
  if (!params.redirect_uri || !client.redirect_uris.includes(params.redirect_uri) || !isAllowedRedirect(params.redirect_uri)) {
    return htmlResponse("<p>허용되지 않은 redirect_uri예요.</p>", 400);
  }
  const back = (q) => {
    const u = new URL(params.redirect_uri);
    for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
    if (params.state) u.searchParams.set("state", params.state);
    return Response.redirect(u.toString(), 302);
  };
  if ((params.response_type && params.response_type !== "code") || !params.code_challenge || params.code_challenge_method !== "S256") {
    return back({ error: "invalid_request", error_description: "PKCE S256 is required" });
  }
  if (req.method !== "POST") return htmlResponse(authorizePage({ params, client }));
  let hh;
  try {
    hh = await consumeLinkCode(store, params.code, ip);
  } catch (err) {
    return htmlResponse(authorizePage({ params, client, error: err.message }), err.status === 429 ? 429 : 400);
  }
  const code = randomToken("areum_ac_");
  await store.put(
    `authcode:${await sha256(code)}`,
    { clientId: params.client_id, clientName: client.client_name || "원격 에이전트", redirectUri: params.redirect_uri, challenge: params.code_challenge, householdId: hh.id },
    300
  );
  return back({ code });
}

async function issueOAuthTokens(store, hhId, agentId, clientId) {
  const access = await issueAgentToken(store, hhId, agentId, "areum_oa_", ACCESS_TTL_S, { clientId });
  const refresh = randomToken("areum_rt_");
  await store.put(`rt:${await sha256(refresh)}`, { householdId: hhId, agentId, clientId }, REFRESH_TTL_S);
  return { access_token: access, token_type: "Bearer", expires_in: ACCESS_TTL_S, refresh_token: refresh, scope: SCOPES.join(" ") };
}

async function handleToken(req, store, cors) {
  const text = await readBody(req);
  const fail = (error, desc) => json({ error, error_description: desc }, 400, cors);
  let p;
  try {
    p = (req.headers.get("Content-Type") || "").includes("application/json") ? JSON.parse(text || "{}") : Object.fromEntries(new URLSearchParams(text));
  } catch {
    return fail("invalid_request", "malformed body");
  }
  if (p.grant_type === "authorization_code") {
    const key = `authcode:${await sha256(String(p.code ?? ""))}`;
    const rec = await store.get(key);
    if (!rec) return fail("invalid_grant", "code is invalid or expired");
    await store.delete(key);
    if (rec.clientId !== p.client_id || rec.redirectUri !== p.redirect_uri) return fail("invalid_grant", "client or redirect_uri mismatch");
    if (!p.code_verifier || (await sha256(p.code_verifier)) !== rec.challenge) return fail("invalid_grant", "PKCE verification failed");
    const hh = await store.get(`hh:${rec.householdId}`);
    if (!hh) return fail("invalid_grant", "device no longer exists");
    const agent = await addAgent(store, hh, rec.clientName, "oauth");
    return json(await issueOAuthTokens(store, hh.id, agent.id, rec.clientId), 200, cors);
  }
  if (p.grant_type === "refresh_token") {
    const key = `rt:${await sha256(String(p.refresh_token ?? ""))}`;
    const rec = await store.get(key);
    if (!rec || (p.client_id && p.client_id !== rec.clientId)) return fail("invalid_grant", "refresh token is invalid");
    await store.delete(key);
    const hh = await store.get(`hh:${rec.householdId}`);
    if (!hh?.agents.some((a) => a.id === rec.agentId)) return fail("invalid_grant", "grant revoked");
    return json(await issueOAuthTokens(store, rec.householdId, rec.agentId, rec.clientId), 200, cors);
  }
  return fail("unsupported_grant_type", "use authorization_code or refresh_token");
}

async function handleRegister(req, store, cors, ip) {
  if ((await bump(store, `reg:ip:${ip}`, 3600)) > 30) return json({ error: "too_many_requests" }, 429, cors);
  const body = await readJson(req);
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.map(String) : [];
  if (!uris.length || uris.length > 10 || !uris.every(isAllowedRedirect)) {
    return json({ error: "invalid_redirect_uri", error_description: "redirect_uris must be https or http loopback" }, 400, cors);
  }
  const clientId = shortId("areum_c_");
  const client = { client_name: cleanName(body.client_name, "원격 에이전트"), redirect_uris: uris };
  await store.put(`client:${clientId}`, client, 180 * 24 * 3600);
  return json(
    {
      client_id: clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: client.client_name,
      redirect_uris: uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    201,
    cors
  );
}

/* ───────── device API ───────── */

async function handleDeviceApi(req, store, env, path, ip, cors, opts) {
  const m = req.method;
  if (path === "/api/agent/households" && m === "POST") {
    if ((await bump(store, `hhc:ip:${ip}`, 3600)) > HOUSEHOLD_LIMIT_PER_IP) throw new HubError(429, "too_many_requests", "잠시 뒤에 다시 시도해 주세요.");
    const body = await readJson(req);
    const deviceToken = randomToken("areum_dt_");
    const hh = {
      id: shortId("hh_"),
      deviceName: cleanName(body.deviceName, "내 기기"),
      approvalMode: "auto",
      scopes: { read: true, calendar: true, commands: true },
      agents: [],
      deviceLastSeen: Date.now(),
      createdAt: Date.now(),
    };
    await store.put(`hh:${hh.id}`, hh);
    await store.put(`dev:${await sha256(deviceToken)}`, hh.id);
    return json({ householdId: hh.id, deviceToken }, 201, cors);
  }
  if (path === "/api/agent/link-code/redeem" && m === "POST") {
    const body = await readJson(req);
    const hh = await consumeLinkCode(store, body.code, ip);
    const agent = await addAgent(store, hh, cleanName(body.agentName, "로컬 에이전트"), "token");
    const agentToken = await issueAgentToken(store, hh.id, agent.id, "areum_at_");
    return json({ agentToken, agentId: agent.id, householdId: hh.id }, 201, cors);
  }

  const hh = await deviceHousehold(store, req);
  const touch = async () => {
    hh.deviceLastSeen = Date.now();
    await store.put(`hh:${hh.id}`, hh);
  };

  if (path === "/api/agent/household" && m === "GET") {
    await touch();
    return json(publicHousehold(hh), 200, cors);
  }
  if (path === "/api/agent/household" && m === "PATCH") {
    const body = await readJson(req);
    if (body.approvalMode === "auto" || body.approvalMode === "confirm") hh.approvalMode = body.approvalMode;
    if (body.scopes && typeof body.scopes === "object") {
      for (const s of SCOPES) if (typeof body.scopes[s] === "boolean") hh.scopes[s] = body.scopes[s];
    }
    await touch();
    return json(publicHousehold(hh), 200, cors);
  }
  if (path === "/api/agent/link-code" && m === "POST") {
    let code;
    for (let i = 0; i < 5 && !code; i++) {
      const c = randomCode();
      if (!(await store.get(`lc:${c}`))) code = c;
    }
    if (!code) throw new HubError(503, "busy", "잠시 뒤에 다시 시도해 주세요.");
    const prev = await store.get(`lcof:${hh.id}`);
    if (prev) await store.delete(`lc:${prev}`);
    const expiresAt = Date.now() + LINK_CODE_TTL_MS;
    await store.put(`lc:${code}`, { householdId: hh.id, expiresAt }, LINK_CODE_TTL_MS / 1000);
    await store.put(`lcof:${hh.id}`, code, LINK_CODE_TTL_MS / 1000);
    return json({ code, expiresAt }, 201, cors);
  }
  const revoke = /^\/api\/agent\/agents\/([\w-]+)$/.exec(path);
  if (revoke && m === "DELETE") {
    hh.agents = hh.agents.filter((a) => a.id !== revoke[1]);
    await store.put(`hh:${hh.id}`, hh);
    return json({ ok: true }, 200, cors);
  }
  if (path === "/api/agent/inbox" && m === "GET") {
    const wait = Math.min(opts.maxInboxWaitS, Math.max(0, Number(new URL(req.url).searchParams.get("wait")) || 0)) * 1000;
    const until = Date.now() + wait;
    await touch();
    for (;;) {
      const commands = await takeDeliverable(store, hh.id);
      if (commands.length || Date.now() >= until) return json({ commands }, 200, cors);
      await sleep(500);
    }
  }
  if (path === "/api/agent/results" && m === "POST") {
    const body = await readJson(req);
    const id = String(body.id ?? "");
    const list = await loadInbox(store, hh.id);
    if (!list.some((c) => c.id === id)) throw new HubError(404, "unknown_command", "명령을 찾지 못했어요.");
    const data = body.data === undefined ? undefined : JSON.parse(JSON.stringify(body.data).slice(0, 16_000) || "null");
    await store.put(`res:${id}`, { ok: Boolean(body.ok), summary: String(body.summary ?? "").slice(0, 500), ...(data !== undefined ? { data } : {}) }, COMMAND_TTL_MS / 1000);
    await store.put(`inbox:${hh.id}`, list.filter((c) => c.id !== id), COMMAND_TTL_MS / 1000);
    return json({ ok: true }, 200, cors);
  }
  if (path === "/api/agent/snapshot" && m === "PUT") {
    const body = await readJson(req);
    await store.put(`snap:${hh.id}`, sanitizeSnapshot(body));
    await touch();
    return json({ ok: true }, 200, cors);
  }
  throw new HubError(404, "not_found", "Not Found");
}

/* ───────── entry ───────── */

export function isAgentHubPath(pathname) {
  return pathname === "/mcp" || pathname.startsWith("/api/agent/") || pathname.startsWith("/oauth/") || pathname.startsWith("/.well-known/oauth-");
}

/**
 * @param {Request} req
 * @param {{ store: ReturnType<typeof createMemoryStore>, env?: Record<string,string>, clientIp?: string, maxInboxWaitS?: number }} ctx
 * @returns {Promise<Response|null>} null when the path is not handled here
 */
export async function handleAgentHub(req, { store, env = {}, clientIp = "unknown", maxInboxWaitS = 20 }) {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (!isAgentHubPath(path)) return null;
  const isDevice = path.startsWith("/api/agent/");
  const cors = corsFor(req, env, !isDevice);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const base = baseUrlOf(req, env);
  try {
    if (path === "/.well-known/oauth-protected-resource" || path === "/.well-known/oauth-protected-resource/mcp") {
      return json({ resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: SCOPES, bearer_methods_supported: ["header"], resource_name: "아름다운 세상 · 분리배출" }, 200, cors);
    }
    if (path === "/.well-known/oauth-authorization-server" || path === "/.well-known/oauth-authorization-server/mcp") {
      return json(
        {
          issuer: base,
          authorization_endpoint: `${base}/oauth/authorize`,
          token_endpoint: `${base}/oauth/token`,
          registration_endpoint: `${base}/oauth/register`,
          response_types_supported: ["code"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["none"],
          scopes_supported: SCOPES,
          client_id_metadata_document_supported: true,
        },
        200,
        cors
      );
    }
    if (path === "/mcp") return await handleMcp(req, store, env);
    if (path === "/oauth/authorize" && (req.method === "GET" || req.method === "POST")) return await handleAuthorize(req, store, clientIp);
    if (path === "/oauth/token" && req.method === "POST") return await handleToken(req, store, cors);
    if (path === "/oauth/register" && req.method === "POST") return await handleRegister(req, store, cors, clientIp);
    if (isDevice) return await handleDeviceApi(req, store, env, path, clientIp, cors, { maxInboxWaitS });
    return json({ error: "not_found" }, 404, cors);
  } catch (err) {
    if (err instanceof HubError) return json({ ok: false, error: err.code, message: err.message }, err.status, cors);
    return json({ ok: false, error: "internal_error", message: "서버에서 문제가 생겼어요." }, 500, cors);
  }
}

export const AGENT_TOOLS = TOOLS.map(({ name, scope }) => ({ name, scope }));
