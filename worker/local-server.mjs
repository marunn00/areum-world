#!/usr/bin/env node
/**
 * Zero-dependency Node.js backend mirror for local dev & self-hosting (Render / Fly / Railway / Docker).
 * Exposes the exact same API surface as worker/index.ts:
 *   GET /api/health
 *   GET /api/ical-proxy?url=<https-ical-url>
 *   GET /api/dropoffs?lat=<lat>&lon=<lon>&radius=<m>
 */
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  createMemoryStore,
  deviceCorsHeaders,
  ensureLocalDeviceAgent,
  handleAgentHub,
  isAgentHubPath,
  verifyDeviceHousehold,
} from "./agentHub.mjs";
import {
  detectLocalAgents,
  installLocalAgent,
  loadStoredCredentials,
  runLocalSelfTest,
  uninstallLocalAgent,
} from "./localAutoSetup.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_APP_ROOT = path.resolve(__dirname, "..");

function createFileStore(file) {
  let initial = {};
  try {
    initial = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    initial = {};
  }
  let timer = null;
  const store = createMemoryStore(initial, () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(store.dump()), { mode: 0o600 });
      fs.renameSync(tmp, file);
    }, 150);
  });
  return store;
}

async function readNodeBody(req, limit = 70_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("too_large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function isLoopbackIp(ip) {
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}

function toWebRequest(req, url, body, hostFallback) {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
  const proto = req.headers["x-forwarded-proto"] || "http";
  const host = req.headers["x-forwarded-host"] || req.headers.host || hostFallback;
  return new Request(new URL(url.pathname + url.search, `${proto}://${host}`), { method: req.method, headers, body });
}

function sendWebJson(res, status, payload, extraHeaders = {}) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

const TRUSTED_ICAL_HOSTS = [
  "calendar.google.com",
  "calendar.naver.com",
  "outlook.live.com",
  "outlook.office365.com",
  "calendar.kakao.com",
];

function isPrivateHost(hostname) {
  const h = hostname.toLowerCase();
  if (h === "localhost" || h === "::1" || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  return false;
}

function validateIcalUrl(raw) {
  try {
    const u = new URL(raw.replace(/^webcal:\/\//i, "https://"));
    if (u.protocol !== "https:" || isPrivateHost(u.hostname)) return null;
    const host = u.hostname.toLowerCase();
    const okHost =
      TRUSTED_ICAL_HOSTS.some((d) => host === d || host.endsWith(`.${d}`)) ||
      host.endsWith(".icloud.com") ||
      host === "icloud.com";
    const okPath = /\.ics(\?|$)/i.test(u.pathname) || u.pathname.includes("/ical/");
    return okHost || okPath ? u : null;
  } catch {
    return null;
  }
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  });
  res.end(JSON.stringify(payload));
}

export function createLocalBackendServer(options = {}) {
  const host = options.host || process.env.HOST || "127.0.0.1";
  const port = Number(options.port ?? process.env.PORT ?? 8787);
  const dataFile = options.dataFile || process.env.AREUM_AGENT_STORE || path.join(__dirname, ".data", "agent-store.json");
  const homeDir = options.homeDir || os.homedir();
  const appRoot = options.appRoot || DEFAULT_APP_ROOT;
  const platform = options.platform || process.platform;
  const envVars = options.env || process.env;
  const agentStore = createFileStore(dataFile);
  const hubEnv = { ALLOWED_ORIGINS: envVars.ALLOWED_ORIGINS || "", PUBLIC_BASE_URL: envVars.PUBLIC_BASE_URL || "" };

  async function serveLocalAutoSetup(req, res, url) {
    const cleanPath = url.pathname.replace(/\/+$/, "");
    let body;
    if (req.method !== "GET" && req.method !== "HEAD") {
      try {
        body = await readNodeBody(req);
      } catch {
        sendWebJson(res, 413, { ok: false, error: "payload_too_large" });
        return;
      }
    }
    const request = toWebRequest(req, url, body, `${host}:${port}`);
    const cors = deviceCorsHeaders(request, hubEnv);
    if (req.method === "OPTIONS") {
      res.writeHead(204, cors);
      res.end();
      return;
    }
    const ip = req.socket.remoteAddress || "unknown";
    if (!isLoopbackIp(ip)) {
      sendWebJson(res, 403, { ok: false, error: "loopback_only", message: "이 기기 안에서만 자동 설정을 쓸 수 있어요." }, cors);
      return;
    }
    let hh;
    try {
      hh = await verifyDeviceHousehold(agentStore, request);
    } catch (err) {
      sendWebJson(res, err?.status || 401, { ok: false, error: err?.code || "unauthorized", message: err?.message || "기기 인증이 필요해요." }, cors);
      return;
    }

    const baseBackend = `http://${req.headers.host || `${host}:${port}`}`;

    if (cleanPath === "/api/agent/local/detect" && req.method === "GET") {
      const detection = detectLocalAgents({ homeDir, appRoot, platform, env: envVars, backend: baseBackend });
      sendWebJson(res, 200, { ok: true, ...detection }, cors);
      return;
    }

    if (cleanPath === "/api/agent/local/autoconnect" && req.method === "POST") {
      let payload = {};
      try {
        payload = body?.length ? JSON.parse(body.toString("utf8")) : {};
      } catch {
        sendWebJson(res, 400, { ok: false, error: "invalid_json", message: "요청 형식이 올바르지 않아요." }, cors);
        return;
      }
      const initial = detectLocalAgents({ homeDir, appRoot, platform, env: envVars, backend: baseBackend });
      let targetIds = [];
      if (payload.allInstalled) {
        targetIds = initial.targets.filter((t) => t.installed && !t.configBroken).map((t) => t.id);
        if (!targetIds.length) targetIds = ["claude-code"];
      } else if (Array.isArray(payload.targets)) {
        targetIds = payload.targets.map(String);
      } else if (payload.target) {
        targetIds = [String(payload.target)];
      }
      if (!targetIds.length) {
        sendWebJson(res, 400, { ok: false, error: "missing_target", message: "연결할 AI 앱을 먼저 골라 주세요." }, cors);
        return;
      }

      const existingCreds = loadStoredCredentials(homeDir);
      const label = targetIds.length === 1 ? initial.targets.find((t) => t.id === targetIds[0])?.agentName || "내 컴퓨터 AI" : "내 컴퓨터 AI";
      const { agentId, agentToken, household } = await ensureLocalDeviceAgent(agentStore, hh, label, existingCreds?.agentToken || "");

      const results = [];
      for (const targetId of targetIds) {
        try {
          results.push(
            installLocalAgent({
              targetId,
              homeDir,
              appRoot,
              platform,
              env: envVars,
              backend: baseBackend,
              agentToken,
              agentId,
            })
          );
        } catch (err) {
          sendWebJson(res, err?.status || 400, { ok: false, error: err?.code || "install_failed", message: err?.message || "설정에 실패했어요." }, cors);
          return;
        }
      }

      const detection = detectLocalAgents({ homeDir, appRoot, platform, env: envVars, backend: baseBackend });
      const selfTest = await runLocalSelfTest({ backend: baseBackend, homeDir, agentToken });
      sendWebJson(res, 200, { ok: true, results, detection, selfTest, household }, cors);
      return;
    }

    if (cleanPath === "/api/agent/local/uninstall" && req.method === "POST") {
      let payload = {};
      try {
        payload = body?.length ? JSON.parse(body.toString("utf8")) : {};
      } catch {
        sendWebJson(res, 400, { ok: false, error: "invalid_json", message: "요청 형식이 올바르지 않아요." }, cors);
        return;
      }
      try {
        const result = uninstallLocalAgent({ targetId: String(payload.target || ""), homeDir, appRoot, platform, env: envVars });
        const detection = detectLocalAgents({ homeDir, appRoot, platform, env: envVars, backend: baseBackend });
        sendWebJson(res, 200, { ok: true, result, detection }, cors);
      } catch (err) {
        sendWebJson(res, err?.status || 400, { ok: false, error: err?.code || "uninstall_failed", message: err?.message || "설정 제거에 실패했어요." }, cors);
      }
      return;
    }

    if (cleanPath === "/api/agent/local/selftest" && req.method === "POST") {
      const selfTest = await runLocalSelfTest({ backend: baseBackend, homeDir });
      sendWebJson(res, 200, { ok: selfTest.ok, selfTest }, cors);
      return;
    }

    sendWebJson(res, 404, { ok: false, error: "not_found", message: "Not Found" }, cors);
  }

  async function serveAgentHub(req, res, url) {
    let body;
    if (req.method !== "GET" && req.method !== "HEAD") {
      try {
        body = await readNodeBody(req);
      } catch {
        sendJson(res, 413, { ok: false, error: "payload_too_large" });
        return;
      }
    }
    const request = toWebRequest(req, url, body, `${host}:${port}`);
    const response = await handleAgentHub(request, {
      store: agentStore,
      env: hubEnv,
      clientIp: req.socket.remoteAddress || "unknown",
    });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  }

  const server = http.createServer(async (req, res) => {
    const hubUrl = new URL(req.url || "/", "http://local");
    const cleanPath = hubUrl.pathname.replace(/\/+$/, "");
    if (cleanPath.startsWith("/api/agent/local/")) {
      await serveLocalAutoSetup(req, res, hubUrl);
      return;
    }
    if (isAgentHubPath(cleanPath)) {
      await serveAgentHub(req, res, hubUrl);
      return;
    }
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
      });
      res.end();
      return;
    }

    const url = new URL(req.url || "/", `http://${req.headers.host || `${host}:${port}`}`);

    if (url.pathname === "/api/health" || url.pathname === "/") {
      sendJson(res, 200, {
        ok: true,
        service: "areum-v3-local-backend",
        version: "3.2.0",
        features: {
          icalProxy: true,
          osmDropoff: true,
          googleOAuth: Boolean(envVars.GOOGLE_CLIENT_ID),
          agentHub: true,
          mcp: true,
          localAutoSetup: true,
        },
      });
      return;
    }

    if (url.pathname === "/api/ical-proxy" && req.method === "GET") {
      const target = validateIcalUrl(url.searchParams.get("url") || "");
      if (!target) {
        sendJson(res, 400, { ok: false, error: "허용된 HTTPS 캘린더(.ics) 주소만 불러올 수 있어요." });
        return;
      }
      try {
        const upstream = await fetch(target.toString(), { signal: AbortSignal.timeout(6500) });
        if (!upstream.ok) {
          sendJson(res, 502, { ok: false, error: `Upstream ${upstream.status}` });
          return;
        }
        const text = await upstream.text();
        if (!text.includes("BEGIN:VCALENDAR")) {
          sendJson(res, 422, { ok: false, error: "유효한 iCal 형식이 아니에요." });
          return;
        }
        res.writeHead(200, {
          "Content-Type": "text/calendar; charset=utf-8",
          "Access-Control-Allow-Origin": "*",
        });
        res.end(text);
      } catch {
        sendJson(res, 504, { ok: false, error: "캘린더 서버 응답 시간이 초과됐어요." });
      }
      return;
    }

    if (url.pathname === "/api/dropoffs" && req.method === "GET") {
      const lat = Number(url.searchParams.get("lat"));
      const lon = Number(url.searchParams.get("lon"));
      const radius = Math.min(2500, Math.max(300, Number(url.searchParams.get("radius")) || 1000));
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        sendJson(res, 400, { ok: false, error: "lat/lon 파라미터가 필요해요." });
        return;
      }
      const query = `[out:json][timeout:6];(node["amenity"="recycling"](around:${radius},${lat},${lon});way["amenity"="recycling"](around:${radius},${lat},${lon}););out center 20;`;
      try {
        const upstream = await fetch("https://overpass-api.de/api/interpreter", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
          body: `data=${encodeURIComponent(query)}`,
          signal: AbortSignal.timeout(7000),
        });
        if (!upstream.ok) {
          sendJson(res, 502, { ok: false, error: `Overpass ${upstream.status}` });
          return;
        }
        const raw = await upstream.json();
        const items = (raw.elements || []).slice(0, 20).map((el) => ({
          id: `osm_${el.id}`,
          name: el.tags?.name || el.tags?.operator || "주변 재활용 수거함",
          lat: el.lat ?? el.center?.lat ?? lat,
          lon: el.lon ?? el.center?.lon ?? lon,
          accepts: Object.keys(el.tags || {})
            .filter((k) => k.startsWith("recycling:") && el.tags?.[k] === "yes")
            .map((k) => k.replace("recycling:", "")),
          source: "osm-overpass",
        }));
        sendJson(res, 200, { ok: true, count: items.length, items });
      } catch {
        sendJson(res, 502, { ok: false, error: "주변 수거함 조회에 실패했어요." });
      }
      return;
    }

    sendJson(res, 404, { ok: false, error: "Not Found" });
  });

  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const PORT = Number(process.env.PORT || 8787);
  const HOST = process.env.HOST || "127.0.0.1";
  const server = createLocalBackendServer({ port: PORT, host: HOST });
  server.listen(PORT, HOST, () => {
    console.log(`[areum-v3-backend] listening on http://${HOST}:${PORT}`);
  });
}
