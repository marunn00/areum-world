import { dayKey } from "./feedbackLoop";
import { mergeWindows, parseHhmm, type AwayWindow } from "./daily";

export interface EditableCalendarEvent {
  id: string;
  summary: string;
  day: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  origin: "google" | "local";
  htmlLink?: string;
}

export interface GoogleOAuthSession {
  accessToken: string;
  expiresAt: number;
  scope: string;
}

const CLIENT_ID_KEY = "areum_gcal_client_id_v1";
const OAUTH_STATE_KEY = "areum_gcal_oauth_state_v1";
const SESSION_KEY = "areum_gcal_session_v1";
const LOCAL_EVENTS_KEY = "areum_gcal_local_events_v1";
const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events";
const GCAL_API_BASE = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

export function getSavedGoogleClientId(): string {
  const envId = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_GOOGLE_CLIENT_ID?.trim();
  if (envId) return envId;
  try {
    return window.localStorage.getItem(CLIENT_ID_KEY)?.trim() ?? "";
  } catch {
    return "";
  }
}

export function saveGoogleClientId(clientId: string): void {
  try {
    const clean = clientId.trim();
    if (clean) window.localStorage.setItem(CLIENT_ID_KEY, clean);
    else window.localStorage.removeItem(CLIENT_ID_KEY);
  } catch {
    // ignore storage restriction
  }
}

export function getRedirectUri(): string {
  if (typeof window === "undefined") return "http://localhost:4174/";
  return `${window.location.origin}${window.location.pathname}`;
}

export function buildGoogleOAuthUrl(clientId: string, state: string, redirectUri = getRedirectUri()): string {
  const params = new URLSearchParams({
    client_id: clientId.trim(),
    redirect_uri: redirectUri,
    response_type: "token",
    scope: CALENDAR_SCOPE,
    include_granted_scopes: "true",
    prompt: "select_account consent",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export function startGoogleCalendarLogin(clientId: string): { ok: true; url: string } | { ok: false; error: string } {
  const clean = clientId.trim();
  if (!clean || !clean.includes(".apps.googleusercontent.com")) {
    return {
      ok: false,
      error: "Google Cloud OAuth 웹 클라이언트 ID(...apps.googleusercontent.com)를 먼저 입력해 주세요.",
    };
  }
  saveGoogleClientId(clean);
  const state = `gcal_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  try {
    window.sessionStorage.setItem(OAUTH_STATE_KEY, state);
  } catch {
    // ignore
  }
  const url = buildGoogleOAuthUrl(clean, state);
  return { ok: true, url };
}

export function parseGoogleOAuthCallback(hash: string, expectedState?: string | null): GoogleOAuthSession | null {
  const cleanHash = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!cleanHash || !cleanHash.includes("access_token=")) return null;
  const params = new URLSearchParams(cleanHash);
  const token = params.get("access_token");
  const state = params.get("state");
  const expiresIn = Number(params.get("expires_in") ?? "3600");
  const scope = params.get("scope") ?? CALENDAR_SCOPE;
  if (!token) return null;
  if (expectedState && state !== expectedState) return null;
  return {
    accessToken: token,
    expiresAt: Date.now() + Math.max(60, Number.isFinite(expiresIn) ? expiresIn : 3600) * 1000,
    scope,
  };
}

export function consumeGoogleOAuthCallbackFromWindow(): GoogleOAuthSession | null {
  if (typeof window === "undefined") return null;
  let expectedState: string | null = null;
  try {
    expectedState = window.sessionStorage.getItem(OAUTH_STATE_KEY);
  } catch {
    expectedState = null;
  }
  const session = parseGoogleOAuthCallback(window.location.hash, expectedState);
  if (!session) return null;
  try {
    window.sessionStorage.removeItem(OAUTH_STATE_KEY);
    window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  } catch {
    // ignore
  }
  return session;
}

export function loadGoogleSession(): GoogleOAuthSession | null {
  try {
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GoogleOAuthSession;
    if (!parsed?.accessToken || typeof parsed.expiresAt !== "number" || parsed.expiresAt <= Date.now() + 15_000) {
      window.sessionStorage.removeItem(SESSION_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearGoogleSession(): void {
  try {
    window.sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore
  }
}

function toIsoWithLocalTz(day: string, hhmmStr: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const [hh, mm] = hhmmStr.split(":").map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1, hh || 0, mm || 0, 0);
  const offsetMin = -dt.getTimezoneOffset();
  const sign = offsetMin >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMin);
  const oh = String(Math.floor(abs / 60)).padStart(2, "0");
  const om = String(abs % 60).padStart(2, "0");
  return `${day}T${hhmmStr}:00${sign}${oh}:${om}`;
}

function isoToDayAndTime(iso: string): { day: string; time: string } | null {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  const day = dayKey(dt.getTime());
  const time = `${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`;
  return { day, time };
}

interface RawGCalItem {
  id?: string;
  summary?: string;
  status?: string;
  htmlLink?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
}

export function normalizeGoogleEvent(item: RawGCalItem): EditableCalendarEvent | null {
  if (!item.id || item.status === "cancelled") return null;
  if (!item.start?.dateTime || !item.end?.dateTime) return null;
  const s = isoToDayAndTime(item.start.dateTime);
  const e = isoToDayAndTime(item.end.dateTime);
  if (!s || !e) return null;
  return {
    id: item.id,
    summary: (item.summary || "제목 없는 일정").slice(0, 60),
    day: s.day,
    startTime: s.time,
    endTime: e.day === s.day ? e.time : "23:59",
    origin: "google",
    htmlLink: item.htmlLink,
  };
}

export async function fetchGoogleCalendarEvents(
  accessToken: string,
  nowMs = Date.now(),
  daysAhead = 14
): Promise<EditableCalendarEvent[]> {
  const start = new Date(nowMs);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start.getTime() + daysAhead * 86_400_000);

  const params = new URLSearchParams({
    singleEvents: "true",
    orderBy: "startTime",
    timeMin: start.toISOString(),
    timeMax: end.toISOString(),
    maxResults: "40",
  });

  const res = await fetch(`${GCAL_API_BASE}?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(`Google Calendar 조회 실패 (${res.status})`);
  }
  const data = (await res.json()) as { items?: RawGCalItem[] };
  return (data.items ?? [])
    .map(normalizeGoogleEvent)
    .filter((x): x is EditableCalendarEvent => x !== null);
}

export async function updateGoogleCalendarEvent(
  accessToken: string,
  ev: EditableCalendarEvent
): Promise<EditableCalendarEvent> {
  const res = await fetch(`${GCAL_API_BASE}/${encodeURIComponent(ev.id)}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      summary: ev.summary.trim() || "일정",
      start: { dateTime: toIsoWithLocalTz(ev.day, ev.startTime) },
      end: { dateTime: toIsoWithLocalTz(ev.day, ev.endTime) },
    }),
  });
  if (!res.ok) {
    throw new Error(`Google Calendar 수정 실패 (${res.status})`);
  }
  const updated = (await res.json()) as RawGCalItem;
  return normalizeGoogleEvent(updated) ?? ev;
}

export async function createGoogleCalendarEvent(
  accessToken: string,
  draft: Omit<EditableCalendarEvent, "id" | "origin">
): Promise<EditableCalendarEvent> {
  const res = await fetch(GCAL_API_BASE, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      summary: draft.summary.trim() || "분리수거 일정",
      start: { dateTime: toIsoWithLocalTz(draft.day, draft.startTime) },
      end: { dateTime: toIsoWithLocalTz(draft.day, draft.endTime) },
    }),
  });
  if (!res.ok) {
    throw new Error(`Google Calendar 생성 실패 (${res.status})`);
  }
  const created = (await res.json()) as RawGCalItem;
  return (
    normalizeGoogleEvent(created) ?? {
      ...draft,
      id: created.id ?? `gcal_${Date.now().toString(36)}`,
      origin: "google",
    }
  );
}

export async function deleteGoogleCalendarEvent(accessToken: string, eventId: string): Promise<void> {
  const res = await fetch(`${GCAL_API_BASE}/${encodeURIComponent(eventId)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok && res.status !== 204 && res.status !== 410) {
    throw new Error(`Google Calendar 삭제 실패 (${res.status})`);
  }
}

export function googleEventsToAwayWindows(events: EditableCalendarEvent[]): AwayWindow[] {
  const raw: AwayWindow[] = [];
  for (const ev of events) {
    const s = parseHhmm(ev.startTime);
    const e = parseHhmm(ev.endTime);
    if (s === null || e === null || e <= s) continue;
    raw.push({ day: ev.day, startMin: s, endMin: e });
  }
  return mergeWindows(raw);
}

export function loadLocalEditableEvents(nowMs = Date.now()): EditableCalendarEvent[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_EVENTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as EditableCalendarEvent[];
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore
  }
  const today = dayKey(nowMs);
  const tomorrow = dayKey(nowMs + 86_400_000);
  return [
    { id: "loc_1", summary: "저녁 약속 (외출)", day: today, startTime: "19:00", endTime: "21:30", origin: "local" },
    { id: "loc_2", summary: "투명페트·재활용 배출", day: tomorrow, startTime: "20:00", endTime: "20:30", origin: "local" },
  ];
}

export function saveLocalEditableEvents(events: EditableCalendarEvent[]): void {
  try {
    window.localStorage.setItem(LOCAL_EVENTS_KEY, JSON.stringify(events));
  } catch {
    // ignore
  }
}

/**
 * Builds a zero-OAuth Google Calendar web "Add Event" template URL.
 * Works immediately for any Google account without requiring a Google Cloud Client ID.
 */
export function buildGoogleCalendarTemplateUrl(ev: {
  summary: string;
  day: string;
  startTime: string;
  endTime: string;
  details?: string;
}): string {
  const fmt = (d: string, t: string) => `${d.replace(/-/g, "")}T${t.replace(":", "")}00`;
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: ev.summary.trim() || "분리수거 배출",
    dates: `${fmt(ev.day, ev.startTime)}/${fmt(ev.day, ev.endTime)}`,
    details: ev.details ?? "아름다운 세상 v3에서 등록한 우리 집 분리수거 일정이에요.",
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

/**
 * Builds an RFC 5545 .ics string so Apple Calendar, Samsung Calendar, Outlook, or Google Calendar
 * can import the user's events in one tap without any login setup.
 */
export function buildIcsExportContent(events: EditableCalendarEvent[]): string {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const fmt = (d: string, t: string) => `${d.replace(/-/g, "")}T${t.replace(":", "")}00`;
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Areum v3//Recycling Calendar//KO",
    "CALSCALE:GREGORIAN",
  ];
  for (const ev of events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${ev.id}@areum-v3.local`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${fmt(ev.day, ev.startTime)}`,
      `DTEND:${fmt(ev.day, ev.endTime)}`,
      `SUMMARY:${ev.summary.replace(/[\r\n,;/\\]/g, " ")}`,
      "END:VEVENT"
    );
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}

function pad2(n: number): string {
  return String(Math.max(0, Math.min(99, Math.floor(n)))).padStart(2, "0");
}

function parseKoreanClock(raw: string, periodHint?: string): string | null {
  const m24 = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (m24) {
    let h = Number(m24[1]);
    const min = Number(m24[2]);
    if (periodHint === "오후" && h >= 1 && h <= 11) h += 12;
    if (h >= 0 && h <= 23 && min >= 0 && min <= 59) return `${pad2(h)}:${pad2(min)}`;
    return null;
  }
  const mKo = /^(오전|오후|저녁|밤)?\s*(\d{1,2})시(?:\s*(반|(\d{1,2})분))?$/.exec(raw.trim());
  if (mKo) {
    const p = mKo[1] || periodHint;
    let h = Number(mKo[2]);
    const min = mKo[3] === "반" ? 30 : mKo[4] ? Number(mKo[4]) : 0;
    if ((p === "오후" || p === "저녁" || p === "밤") && h >= 1 && h <= 11) h += 12;
    if (p === "오전" && h === 12) h = 0;
    if (h >= 0 && h <= 23 && min >= 0 && min <= 59) return `${pad2(h)}:${pad2(min)}`;
  }
  return null;
}

/**
 * Deterministic multi-line calendar paste parser for Google/Naver/Apple Calendar & KakaoTalk text.
 * Supports patterns like:
 *   "12/13 19:00~21:30 저녁 약속"
 *   "2026-12-14 14:00 - 16:00 팀 미팅"
 *   "내일 오후 7시 반부터 10시 야근"
 */
export function parsePastedCalendarText(rawText: string, nowMs = Date.now()): EditableCalendarEvent[] {
  const base = new Date(nowMs);
  const year = base.getFullYear();
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const out: EditableCalendarEvent[] = [];
  lines.forEach((line, idx) => {
    let day = dayKey(nowMs);
    let rest = line;

    const isoDate = /(\d{4})[-./](\d{1,2})[-./](\d{1,2})/.exec(rest);
    const mdDate = /(?:^|\s)(\d{1,2})[/월.]\s*(\d{1,2})일?/.exec(rest);
    if (isoDate) {
      day = `${isoDate[1]}-${pad2(Number(isoDate[2]))}-${pad2(Number(isoDate[3]))}`;
      rest = rest.replace(isoDate[0], " ");
    } else if (mdDate) {
      day = `${year}-${pad2(Number(mdDate[1]))}-${pad2(Number(mdDate[2]))}`;
      rest = rest.replace(mdDate[0], " ");
    } else if (/모레/.test(rest)) {
      day = dayKey(nowMs + 2 * 86_400_000);
      rest = rest.replace(/모레/, " ");
    } else if (/내일/.test(rest)) {
      day = dayKey(nowMs + 86_400_000);
      rest = rest.replace(/내일/, " ");
    } else if (/오늘/.test(rest)) {
      day = dayKey(nowMs);
      rest = rest.replace(/오늘/, " ");
    }

    let startTime: string | null = null;
    let endTime: string | null = null;

    const rangeColon = /(오전|오후)?\s*(\d{1,2}:\d{2})\s*(?:~|-|–|부터)\s*(오전|오후)?\s*(\d{1,2}:\d{2})/.exec(rest);
    const rangeKo = /(오전|오후|저녁|밤)?\s*(\d{1,2}시(?:\s*(?:반|\d{1,2}분))?)\s*(?:~|-|부터)\s*(오전|오후|저녁|밤)?\s*(\d{1,2}시(?:\s*(?:반|\d{1,2}분))?)(?:까지)?/.exec(rest);

    if (rangeColon) {
      startTime = parseKoreanClock(rangeColon[2], rangeColon[1]);
      endTime = parseKoreanClock(rangeColon[4], rangeColon[3] || rangeColon[1]);
      rest = rest.replace(rangeColon[0], " ");
    } else if (rangeKo) {
      const p1 = rangeKo[1];
      const p2 = rangeKo[3] || p1;
      startTime = parseKoreanClock(`${p1 ?? ""} ${rangeKo[2]}`, p1);
      endTime = parseKoreanClock(`${p2 ?? ""} ${rangeKo[4]}`, p2);
      rest = rest.replace(rangeKo[0], " ");
    }

    if (!startTime || !endTime) return;
    const sMin = parseHhmm(startTime);
    const eMin = parseHhmm(endTime);
    if (sMin === null || eMin === null || eMin <= sMin) return;

    const summary = rest
      .replace(/\([월화수목금토일]\)|[월화수목금토일]요일/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 48);

    out.push({
      id: `paste_${Date.now().toString(36)}_${idx}`,
      summary: summary || "가져온 일정",
      day,
      startTime,
      endTime,
      origin: "local",
    });
  });
  return out;
}

/** Parses standard VEVENT lines from an .ics feed into EditableCalendarEvent rows */
export function parseIcsEditableEvents(icsText: string, nowMs = Date.now(), daysAhead = 14): EditableCalendarEvent[] {
  const unfolded = icsText.replace(/\r?\n[ \t]/g, "");
  const blocks = unfolded.split("BEGIN:VEVENT").slice(1);
  const minDay = dayKey(nowMs);
  const maxDay = dayKey(nowMs + daysAhead * 86_400_000);
  const out: EditableCalendarEvent[] = [];

  blocks.forEach((blk, idx) => {
    const endIdx = blk.indexOf("END:VEVENT");
    const body = endIdx >= 0 ? blk.slice(0, endIdx) : blk;
    const getVal = (key: string) => {
      const m = new RegExp(`^${key}(?:;[^:]*)?:(.*)$`, "m").exec(body);
      return m ? m[1].trim() : "";
    };
    const dtStart = getVal("DTSTART");
    const dtEnd = getVal("DTEND");
    const summary = getVal("SUMMARY") || "캘린더 일정";
    const parseIcsDt = (s: string): { day: string; time: string } | null => {
      const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})/.exec(s);
      if (!m) return null;
      if (s.endsWith("Z")) {
        const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])));
        return { day: dayKey(dt.getTime()), time: `${pad2(dt.getHours())}:${pad2(dt.getMinutes())}` };
      }
      return { day: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}` };
    };
    const s = parseIcsDt(dtStart);
    const e = parseIcsDt(dtEnd);
    if (!s || !e) return;
    if (s.day < minDay || s.day > maxDay) return;
    out.push({
      id: `ics_${idx}_${s.day}_${s.time.replace(":", "")}`,
      summary: summary.replace(/\\,/g, ",").slice(0, 56),
      day: s.day,
      startTime: s.time,
      endTime: e.day === s.day ? e.time : "23:59",
      origin: "local",
    });
  });
  return out.sort((a, b) => `${a.day}${a.startTime}`.localeCompare(`${b.day}${b.startTime}`));
}

const BACKEND_URL_KEY = "areum_backend_url_v1";

export function getBackendApiBase(): string {
  try {
    const saved = (window.localStorage.getItem(BACKEND_URL_KEY) ?? "").trim().replace(/\/+$/, "");
    if (saved) return saved;
  } catch {
    // ignore storage failures
  }
  const envUrl = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_BACKEND_URL?.trim();
  return envUrl ? envUrl.replace(/\/+$/, "") : "";
}

export function setBackendApiBase(rawUrl: string): string {
  const clean = rawUrl.trim().replace(/\/+$/, "");
  if (clean && !/^https?:\/\/[^/\s]+/i.test(clean)) {
    throw new Error("http:// 또는 https:// 로 시작하는 주소를 입력해 주세요.");
  }
  try {
    if (clean) window.localStorage.setItem(BACKEND_URL_KEY, clean);
    else window.localStorage.removeItem(BACKEND_URL_KEY);
  } catch {
    // ignore storage failures
  }
  return clean;
}

/**
 * Fetches an external Google / Apple / Naver iCal (.ics) URL via the configured Cloudflare Worker
 * proxy (if available) or directly when CORS allows.
 */
export async function fetchIcalUrlEvents(rawUrl: string): Promise<EditableCalendarEvent[]> {
  const normalized = rawUrl.trim().replace(/^webcal:\/\//i, "https://");
  if (!/^https:\/\//i.test(normalized)) {
    throw new Error("https:// 또는 webcal:// 로 시작하는 캘린더 주소를 입력해 주세요.");
  }
  const backend = getBackendApiBase();
  const target = backend
    ? `${backend}/api/ical-proxy?url=${encodeURIComponent(normalized)}`
    : normalized;
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 7000);
  try {
    const res = await fetch(target, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`캘린더 주소 조회 실패 (${res.status})`);
    const text = await res.text();
    if (!text.includes("BEGIN:VCALENDAR")) {
      throw new Error("올바른 iCal(.ics) 캘린더 형식이 아니에요.");
    }
    return parseIcsEditableEvents(text);
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error("캘린더 서버 응답이 지연돼 중단했어요.");
    }
    throw new Error(
      backend
        ? err instanceof Error
          ? err.message
          : "캘린더 주소를 불러오지 못했어요."
        : "브라우저 보안 정책(CORS)으로 직접 주소 읽기가 막혔어요. 아래 '.ics 파일 가져오기' 또는 '텍스트 복붙'을 쓰시거나 백엔드 프록시를 연결해 주세요."
    );
  } finally {
    window.clearTimeout(timer);
  }
}
