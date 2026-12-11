/**
 * Areum v3 Lightweight Edge Backend (Cloudflare Worker)
 * - /api/health      : service status & enabled capabilities
 * - /api/ical-proxy  : SSRF-hardened CORS proxy for Google / Apple iCloud / Naver / Outlook iCal (.ics) feeds
 * - /api/dropoffs    : Edge-cached OpenStreetMap Overpass recycling dropoff lookup
 * - /api/oauth/google/start & /callback : optional server-assisted Google Calendar OAuth (env secrets only)
 */

import { createKvStore, handleAgentHub, isAgentHubPath } from "./agentHub.mjs";

interface KvNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface Env {
  ALLOWED_ORIGINS?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  PUBLIC_BASE_URL?: string;
  AGENT_KV?: KvNamespaceLike;
}

const TRUSTED_ICAL_HOSTS = [
  "calendar.google.com",
  "calendar.naver.com",
  "outlook.live.com",
  "outlook.office365.com",
  "calendar.kakao.com",
];

function isPrivateOrForbiddenHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === "localhost" || h === "::1" || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (/^\[?(fc|fd|fe80)/i.test(h)) return true;
  return false;
}

function isAllowedIcalUrl(raw: string): URL | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") return null;
    if (isPrivateOrForbiddenHost(u.hostname)) return null;
    const host = u.hostname.toLowerCase();
    const isTrustedHost =
      TRUSTED_ICAL_HOSTS.some((d) => host === d || host.endsWith(`.${d}`)) ||
      host.endsWith(".icloud.com") ||
      host === "icloud.com";
    const looksLikeIcs = /\.ics(\?|$)/i.test(u.pathname) || u.pathname.includes("/ical/");
    if (!isTrustedHost && !looksLikeIcs) return null;
    return u;
  } catch {
    return null;
  }
}

function corsHeaders(req: Request, env: Env): HeadersInit {
  const origin = req.headers.get("Origin") || "*";
  const allowList = (env.ALLOWED_ORIGINS || "*")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const allowOrigin = allowList.includes("*") || allowList.includes(origin) ? origin : allowList[0] || "*";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    Vary: "Origin",
  };
}

function jsonResp(data: unknown, status: number, req: Request, env: Env): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...corsHeaders(req, env),
    },
  });
}

async function handleIcalProxy(req: Request, url: URL, env: Env): Promise<Response> {
  const rawTarget = url.searchParams.get("url") || "";
  const target = isAllowedIcalUrl(rawTarget.replace(/^webcal:\/\//i, "https://"));
  if (!target) {
    return jsonResp(
      { ok: false, error: "허용된 HTTPS 캘린더(.ics) 주소만 불러올 수 있어요." },
      400,
      req,
      env
    );
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6500);
  try {
    const upstream = await fetch(target.toString(), {
      signal: ctrl.signal,
      headers: { "User-Agent": "Areum-v3-CalendarProxy/1.0" },
    });
    if (!upstream.ok) {
      return jsonResp({ ok: false, error: `Upstream returned ${upstream.status}` }, 502, req, env);
    }
    const text = await upstream.text();
    if (text.length > 1_200_000) {
      return jsonResp({ ok: false, error: "캘린더 파일 크기가 1.2MB를 초과해요." }, 413, req, env);
    }
    if (!text.includes("BEGIN:VCALENDAR")) {
      return jsonResp({ ok: false, error: "유효한 iCal(VCALENDAR) 응답이 아니에요." }, 422, req, env);
    }
    return new Response(text, {
      status: 200,
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Cache-Control": "private, max-age=120",
        ...corsHeaders(req, env),
      },
    });
  } catch {
    return jsonResp({ ok: false, error: "캘린더 서버 응답 시간이 초과됐어요." }, 504, req, env);
  } finally {
    clearTimeout(timer);
  }
}

async function handleDropoffs(req: Request, url: URL, env: Env): Promise<Response> {
  const lat = Number(url.searchParams.get("lat"));
  const lon = Number(url.searchParams.get("lon"));
  const radius = Math.min(2500, Math.max(300, Number(url.searchParams.get("radius")) || 1000));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return jsonResp({ ok: false, error: "올바른 위도(lat)·경도(lon)가 필요해요." }, 400, req, env);
  }

  const query = `[out:json][timeout:6];(node["amenity"="recycling"](around:${radius},${lat},${lon});way["amenity"="recycling"](around:${radius},${lat},${lon}););out center 20;`;
  try {
    const upstream = await fetch("https://overpass-api.de/api/interpreter", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body: `data=${encodeURIComponent(query)}`,
    });
    if (!upstream.ok) {
      return jsonResp({ ok: false, error: `Overpass returned ${upstream.status}` }, 502, req, env);
    }
    const raw = (await upstream.json()) as {
      elements?: Array<{
        id: number;
        lat?: number;
        lon?: number;
        center?: { lat: number; lon: number };
        tags?: Record<string, string>;
      }>;
    };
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
    return new Response(JSON.stringify({ ok: true, count: items.length, items }), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=900",
        ...corsHeaders(req, env),
      },
    });
  } catch {
    return jsonResp({ ok: false, error: "주변 수거함 API 조회 중 오류가 발생했어요." }, 502, req, env);
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const hubPath = new URL(req.url).pathname.replace(/\/+$/, "");
    if (isAgentHubPath(hubPath)) {
      if (!env.AGENT_KV) {
        return jsonResp({ ok: false, error: "에이전트 연결 저장소(AGENT_KV)가 아직 Worker에 연결되지 않았어요." }, 503, req, env);
      }
      const res = await handleAgentHub(req, {
        store: createKvStore(env.AGENT_KV),
        env: { ALLOWED_ORIGINS: env.ALLOWED_ORIGINS ?? "", PUBLIC_BASE_URL: env.PUBLIC_BASE_URL ?? "" },
        clientIp: req.headers.get("CF-Connecting-IP") ?? "unknown",
        maxInboxWaitS: 8,
      });
      if (res) return res;
    }
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(req, env) });
    }
    const url = new URL(req.url);
    if (url.pathname === "/api/health" || url.pathname === "/") {
      return jsonResp(
        {
          ok: true,
          service: "areum-v3-worker",
          version: "3.1.0",
          features: {
            icalProxy: true,
            osmDropoff: true,
            googleOAuth: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
            agentHub: Boolean(env.AGENT_KV),
            mcp: Boolean(env.AGENT_KV),
          },
        },
        200,
        req,
        env
      );
    }
    if (url.pathname === "/api/ical-proxy" && req.method === "GET") {
      return handleIcalProxy(req, url, env);
    }
    if (url.pathname === "/api/dropoffs" && req.method === "GET") {
      return handleDropoffs(req, url, env);
    }
    if (url.pathname === "/api/oauth/google/start" && req.method === "GET") {
      if (!env.GOOGLE_CLIENT_ID) {
        return jsonResp(
          { ok: false, error: "GOOGLE_CLIENT_ID 시크릿이 아직 Worker에 등록되지 않았어요." },
          501,
          req,
          env
        );
      }
      const returnTo = url.searchParams.get("return_to") || "https://marunn00.github.io/areum-world/";
      const params = new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID,
        redirect_uri: `${url.origin}/api/oauth/google/callback`,
        response_type: "token",
        scope: "https://www.googleapis.com/auth/calendar.events",
        include_granted_scopes: "true",
        prompt: "select_account consent",
        state: returnTo,
      });
      return Response.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`, 302);
    }
    return jsonResp({ ok: false, error: "Not Found" }, 404, req, env);
  },
};
