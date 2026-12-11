import { CATS, matchKB } from "./kb";
import { parseHhmm, type AwayWindow, type DailyItem } from "./daily";
import { buildRecycleCalendar, formatIsoDate } from "./recycleCalendar";
import { getBackendApiBase, setBackendApiBase, type EditableCalendarEvent } from "./googleCalendar";

/* ───────── 계약: worker/agentHub.mjs 와 같은 모양 ───────── */

export type AgentScope = "read" | "calendar" | "commands";
export type ApprovalMode = "auto" | "confirm";
export type LocalTargetId = "claude-desktop" | "cursor" | "claude-code";

export interface LocalAgentTarget {
  id: LocalTargetId;
  name: string;
  agentName: string;
  installed: boolean;
  configured: boolean;
  configBroken: boolean;
  displayPath: string;
  needsRestart: boolean;
  restartHint: string;
}

export interface LocalDetectionInfo {
  platform: string;
  credentialsReady: boolean;
  targets: LocalAgentTarget[];
  manualSnippet: string;
}

export interface SelfTestStep {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

export interface SelfTestResult {
  ok: boolean;
  toolCount: number;
  statusText: string;
  steps: SelfTestStep[];
}

export interface AutoConnectResultItem {
  ok: true;
  targetId: LocalTargetId;
  name: string;
  agentName: string;
  displayPath: string;
  backedUp: boolean;
  needsRestart: boolean;
  restartHint: string;
}

export interface AutoConnectResponse {
  ok: true;
  results: AutoConnectResultItem[];
  detection: LocalDetectionInfo;
  selfTest: SelfTestResult;
  household: HouseholdInfo;
}

export interface BackendHealth {
  online: boolean;
  localAutoSetup: boolean;
}

export interface ConnectedAgent {
  id: string;
  name: string;
  kind: "token" | "oauth";
  createdAt: number;
  lastUsedAt: number | null;
}

export interface HouseholdInfo {
  householdId: string;
  approvalMode: ApprovalMode;
  scopes: Record<AgentScope, boolean>;
  agents: ConnectedAgent[];
  deviceLastSeen: number;
}

export interface InboxCommand {
  id: string;
  tool: "run_command" | "add_calendar_event" | "undo_last" | "how_to_sort" | string;
  args: Record<string, unknown>;
  agentName: string;
  createdAt: number;
}

export interface AgentSnapshotPayload {
  updatedAt: number;
  region: { id: string; name: string } | null;
  recycleDays: string[];
  recycleTime: string | null;
  upcomingEvents: Array<{ id: string; summary: string; day: string; startTime: string; endTime: string }>;
  awayWindows: AwayWindow[];
  errands: Array<{ id: string; label: string }>;
  shopping: Array<{ id: string; label: string }>;
  recommendedDays: Array<{ day: string; score: number }>;
}

/* ───────── 기기 연결 정보 ───────── */

const DEVICE_KEY = "areum_agent_device_v1";
export const DEFAULT_AGENT_BACKEND = "http://127.0.0.1:8787";

interface DeviceLink {
  householdId: string;
  deviceToken: string;
  backend: string;
}

export function agentBackendBase(): string {
  return getBackendApiBase() || DEFAULT_AGENT_BACKEND;
}

export function isLocalBackendUrl(url = agentBackendBase()): boolean {
  return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(url);
}

export function updateAgentBackendUrl(rawUrl: string): string {
  const saved = setBackendApiBase(rawUrl);
  saveDeviceLink(null);
  return saved || DEFAULT_AGENT_BACKEND;
}

export function loadDeviceLink(): DeviceLink | null {
  try {
    const raw = window.localStorage.getItem(DEVICE_KEY);
    const v = raw ? (JSON.parse(raw) as DeviceLink) : null;
    return v?.deviceToken && v.backend === agentBackendBase() ? v : null;
  } catch {
    return null;
  }
}

function saveDeviceLink(v: DeviceLink | null) {
  try {
    if (v) window.localStorage.setItem(DEVICE_KEY, JSON.stringify(v));
    else window.localStorage.removeItem(DEVICE_KEY);
  } catch {
    // 저장이 막힌 브라우저는 이번 실행 동안만 연결된다.
  }
}

export class AgentApiError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

async function api<T>(path: string, init: RequestInit = {}, signal?: AbortSignal): Promise<T> {
  const link = loadDeviceLink();
  const headers = new Headers(init.headers);
  if (init.body) headers.set("Content-Type", "application/json");
  if (link) headers.set("Authorization", `Bearer ${link.deviceToken}`);
  let res: Response;
  try {
    res = await fetch(`${agentBackendBase()}${path}`, { ...init, headers, signal });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new AgentApiError(0, "연결 서버가 꺼져 있어요.");
  }
  const body = (await res.json().catch(() => ({}))) as T & { message?: string };
  if (res.status === 401) saveDeviceLink(null);
  if (!res.ok) throw new AgentApiError(res.status, body.message ?? `요청이 실패했어요 (${res.status}).`);
  return body;
}

export async function checkAgentBackend(): Promise<BackendHealth> {
  try {
    const res = await fetch(`${agentBackendBase()}/api/health`, { signal: AbortSignal.timeout(2500) });
    const body = (await res.json()) as { features?: { agentHub?: boolean; localAutoSetup?: boolean } };
    const online = res.ok && body.features?.agentHub === true;
    return { online, localAutoSetup: online && body.features?.localAutoSetup === true };
  } catch {
    return { online: false, localAutoSetup: false };
  }
}

export async function ensureHousehold(): Promise<DeviceLink> {
  const existing = loadDeviceLink();
  if (existing) return existing;
  const created = await api<{ householdId: string; deviceToken: string }>("/api/agent/households", {
    method: "POST",
    body: JSON.stringify({ deviceName: /iPhone|Android/i.test(navigator.userAgent) ? "내 휴대폰" : "내 컴퓨터" }),
  });
  const link = { ...created, backend: agentBackendBase() };
  saveDeviceLink(link);
  return link;
}

export const getHousehold = () => api<HouseholdInfo>("/api/agent/household");
export const patchHousehold = (patch: Partial<Pick<HouseholdInfo, "approvalMode" | "scopes">>) =>
  api<HouseholdInfo>("/api/agent/household", { method: "PATCH", body: JSON.stringify(patch) });
export const createLinkCode = () => api<{ code: string; expiresAt: number }>("/api/agent/link-code", { method: "POST" });
export const revokeAgent = (id: string) => api<{ ok: true }>(`/api/agent/agents/${encodeURIComponent(id)}`, { method: "DELETE" });
export const pollInbox = (waitSec: number, signal?: AbortSignal) =>
  api<{ commands: InboxCommand[] }>(`/api/agent/inbox?wait=${waitSec}`, {}, signal);
export const postResult = (id: string, ok: boolean, summary: string, data?: unknown) =>
  api<{ ok: true }>("/api/agent/results", { method: "POST", body: JSON.stringify({ id, ok, summary, data }) });
export const putSnapshot = (snap: AgentSnapshotPayload) => api<{ ok: true }>("/api/agent/snapshot", { method: "PUT", body: JSON.stringify(snap) });

export const detectLocalAgentsApi = () => api<LocalDetectionInfo>("/api/agent/local/detect");
export const autoConnectLocalAgentsApi = (body: { target?: LocalTargetId; targets?: LocalTargetId[]; allInstalled?: boolean }) =>
  api<AutoConnectResponse>("/api/agent/local/autoconnect", { method: "POST", body: JSON.stringify(body) });
export const uninstallLocalAgentApi = (target: LocalTargetId) =>
  api<{ ok: true; detection: LocalDetectionInfo }>("/api/agent/local/uninstall", { method: "POST", body: JSON.stringify({ target }) });
export const runLocalSelfTestApi = () => api<{ ok: boolean; selfTest: SelfTestResult }>("/api/agent/local/selftest", { method: "POST", body: "{}" });

/* ───────── 순수 계산 ───────── */

export type InboxAction =
  | { type: "text"; text: string }
  | { type: "calendar"; day: string; startMin: number; endMin: number; title: string }
  | { type: "undo" }
  | { type: "sort"; item: string }
  | { type: "invalid"; reason: string };

/** 서버가 이미 검사하지만, 앱은 받은 값을 다시 검사한 뒤에만 실행한다. */
export function inboxToAction(cmd: Pick<InboxCommand, "tool" | "args">): InboxAction {
  const s = (k: string) => (typeof cmd.args?.[k] === "string" ? (cmd.args[k] as string).trim() : "");
  switch (cmd.tool) {
    case "run_command":
      return s("text") ? { type: "text", text: s("text").slice(0, 200) } : { type: "invalid", reason: "명령 문장이 비어 있어요." };
    case "how_to_sort":
      return s("item") ? { type: "sort", item: s("item").slice(0, 60) } : { type: "invalid", reason: "물건 이름이 비어 있어요." };
    case "undo_last":
      return { type: "undo" };
    case "add_calendar_event": {
      const day = s("date");
      const startMin = parseHhmm(s("start"));
      const endMin = parseHhmm(s("end"));
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || startMin === null || endMin === null || endMin <= startMin || !s("title")) {
        return { type: "invalid", reason: "날짜(YYYY-MM-DD)와 시작·끝 시각(HH:MM)이 필요해요." };
      }
      return { type: "calendar", day, startMin, endMin, title: s("title").slice(0, 80) };
    }
    default:
      return { type: "invalid", reason: `모르는 명령이에요: ${cmd.tool}` };
  }
}

export function answerHowToSort(item: string): { found: boolean; text: string; category?: string; steps?: string[] } {
  const { entry } = matchKB(item);
  if (!entry) return { found: false, text: `'${item}'은(는) 앱 사전에 없어요. 앱에서 사진으로 찍어 확인해 주세요.` };
  const cat = CATS[entry.cat];
  return {
    found: true,
    category: cat.name,
    steps: entry.steps,
    text: `${entry.item} → ${cat.name}. ${entry.steps.join(" → ")}${entry.caution ? ` (주의: ${entry.caution})` : ""}`,
  };
}

export function buildAgentSnapshot(params: {
  nowMs: number;
  region: { id: string; name: string } | null;
  recycleDays: string[];
  recycleTime: string | null;
  events: EditableCalendarEvent[];
  awayWindows: AwayWindow[];
  errands: DailyItem[];
  shopping: DailyItem[];
}): AgentSnapshotPayload {
  const { nowMs } = params;
  const today = formatIsoDate(new Date(nowMs));
  const horizon = formatIsoDate(new Date(nowMs + 14 * 86_400_000));
  const now = new Date(nowMs);
  const recommended = [0, 1].flatMap((offset) => {
    const m = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    return buildRecycleCalendar({ year: m.getFullYear(), monthIndex: m.getMonth(), anchorIso: today, pace: "average", collectionDays: params.recycleDays })
      .cells.filter((c) => c.inMonth && c.iso >= today && c.iso <= horizon && c.intensity >= 3);
  });
  const open = (items: DailyItem[]) => items.filter((i) => !i.resolvedAt).slice(0, 30).map((i) => ({ id: i.id, label: i.label }));
  return {
    updatedAt: nowMs,
    region: params.region,
    recycleDays: params.recycleDays,
    recycleTime: params.recycleTime,
    upcomingEvents: params.events
      .filter((e) => e.day >= today && e.day <= horizon)
      .sort((a, b) => (a.day + a.startTime).localeCompare(b.day + b.startTime))
      .slice(0, 40)
      .map(({ id, summary, day, startTime, endTime }) => ({ id, summary, day, startTime, endTime })),
    awayWindows: params.awayWindows.filter((w) => w.day >= today).slice(0, 40),
    errands: open(params.errands),
    shopping: open(params.shopping),
    recommendedDays: recommended.map((c) => ({ day: c.iso, score: Math.round(c.score * 100) / 100 })),
  };
}

/* ───────── 에이전트별 연결 안내 (초등학생도 혼자 따라 하는 쉬운 단계) ───────── */

export interface AgentSetupGuide {
  id: "claude-desktop" | "cursor" | "claude-code" | "claude-duet" | "chatgpt-dots" | "pickle";
  name: string;
  shortDesc: string;
  mode: "local-auto" | "remote-oauth";
  localTarget?: LocalTargetId;
  openUrl?: string;
  openLabel?: string;
  steps: string[];
  copy: string;
  copyLabel: string;
}

export interface AgentSamplePrompt {
  id: string;
  text: string;
  hint: string;
  tryableInApp: boolean;
}

export const AGENT_SAMPLE_PROMPTS: AgentSamplePrompt[] = [
  { id: "milk", text: "우유 다 먹었어", hint: "장보기 목록에 쏙 들어가요", tryableInApp: true },
  { id: "snack", text: "과자 봉지 어떻게 버려?", hint: "버리는 법을 바로 알려 줘요", tryableInApp: true },
  { id: "academy", text: "내일 저녁 7시부터 9시까지 학원 가", hint: "외출 시간을 빼고 버릴 시간을 잡아 줘요", tryableInApp: true },
  { id: "battery", text: "건전지 버려야 해", hint: "외출할 때 챙길 보관함에 넣어 줘요", tryableInApp: true },
];

export function buildAgentSetupGuides(backend: string, code: string | null): AgentSetupGuide[] {
  const connector = `${backend}/mcp`;
  const cli = `npm run agent:connect -- ${code ?? "<숫자6자리>"}`;
  return [
    {
      id: "claude-desktop",
      name: "Claude 앱",
      shortDesc: "컴퓨터에 깔린 클로드",
      mode: "local-auto",
      localTarget: "claude-desktop",
      copy: `${cli} --target claude-desktop`,
      copyLabel: "수동 연결 명령",
      steps: [
        "위 '버튼 한 번으로 자동 연결하기'를 눌러요.",
        "연결이 끝나면 Claude 앱을 한 번 껐다가 다시 켜요.",
        "이제 채팅창에 말을 걸면 이 앱과 바로 연결돼요!",
      ],
    },
    {
      id: "cursor",
      name: "Cursor",
      shortDesc: "커서 AI",
      mode: "local-auto",
      localTarget: "cursor",
      copy: `${cli} --target cursor`,
      copyLabel: "수동 연결 명령",
      steps: [
        "위 '버튼 한 번으로 자동 연결하기'를 눌러요.",
        "연결이 끝나면 Cursor를 한 번 껐다가 다시 켜요.",
        "채팅창에서 분리배출·달력 일을 바로 시킬 수 있어요!",
      ],
    },
    {
      id: "claude-code",
      name: "Claude Code",
      shortDesc: "클로드 코드",
      mode: "local-auto",
      localTarget: "claude-code",
      copy: `${cli} --target claude-code`,
      copyLabel: "수동 연결 명령",
      steps: [
        "위 '버튼 한 번으로 자동 연결하기'를 눌러요.",
        "이 폴더에서 Claude Code를 열면 따로 설정하지 않아도 바로 붙어요!",
      ],
    },
    {
      id: "claude-duet",
      name: "Claude 웹 · Duet",
      shortDesc: "인터넷 클로드",
      mode: "remote-oauth",
      openUrl: "https://claude.ai/settings/connectors",
      openLabel: "클로드 설정 바로 열기",
      copy: connector,
      copyLabel: "연결 주소",
      steps: [
        "1번 버튼으로 '연결 주소'를 복사해요.",
        "클로드 설정 → 커넥터 → '사용자 지정 커넥터 추가'에 주소를 붙여 넣어요.",
        "새 창이 열리면 아래 숫자 6자리를 넣고 '네, 연결할게요'를 누르면 끝!",
      ],
    },
    {
      id: "chatgpt-dots",
      name: "ChatGPT · Dots",
      shortDesc: "챗지피티",
      mode: "remote-oauth",
      openUrl: "https://chatgpt.com/#settings/Connectors",
      openLabel: "ChatGPT 설정 열기",
      copy: connector,
      copyLabel: "연결 주소",
      steps: [
        "1번 버튼으로 '연결 주소'를 복사해요.",
        "ChatGPT 설정 → 커넥터 → 만들기에서 주소를 붙이고 로그인(OAuth)을 골라요.",
        "새 창이 열리면 아래 숫자 6자리를 넣고 '네, 연결할게요'를 누르면 끝!",
      ],
    },
    {
      id: "pickle",
      name: "Pickle",
      shortDesc: "피클 AI",
      mode: "remote-oauth",
      copy: connector,
      copyLabel: "연결 주소",
      steps: [
        "1번 버튼으로 '연결 주소'를 복사해요.",
        "Pickle → 연결(Connections) → MCP 서버 추가에 주소를 붙여 넣어요.",
        "새 창이 열리면 아래 숫자 6자리를 넣어요. (맥 앱에서 파일로 붙일 땐 아래 '다른 앱용 설정 복사'도 돼요!)",
      ],
    },
  ];
}
