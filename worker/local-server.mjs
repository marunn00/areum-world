#!/usr/bin/env node
/**
 * Zero-dependency Node.js backend mirror for local dev & self-hosting (Render / Fly / Railway / Docker).
 * Exposes the exact same API surface as worker/index.ts:
 *   GET /api/health
 *   GET /api/ical-proxy?url=<https-ical-url>
 *   GET /api/dropoffs?lat=<lat>&lon=<lon>&radius=<m>
 */
import http from "node:http";

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "127.0.0.1";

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

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    });
    res.end();
    return;
  }

  const url = new URL(req.url || "/", `http://${req.headers.host || `${HOST}:${PORT}`}`);

  if (url.pathname === "/api/health" || url.pathname === "/") {
    sendJson(res, 200, {
      ok: true,
      service: "areum-v3-local-backend",
      version: "3.1.0",
      features: { icalProxy: true, osmDropoff: true, googleOAuth: Boolean(process.env.GOOGLE_CLIENT_ID) },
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

server.listen(PORT, HOST, () => {
  console.log(`[areum-v3-backend] listening on http://${HOST}:${PORT}`);
});
