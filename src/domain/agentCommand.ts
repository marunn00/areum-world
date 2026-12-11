import type { DerivedMeta, DomainEvent } from "./schemas";
import { dayKey } from "./feedbackLoop";
import { ERRAND_GUIDE, errandKindFromText, maskFreeText, type ErrandKind } from "./daily";

export interface RegionRef {
  id: string;
  sido: string;
  sigungu: string;
}

export type AgentCommand =
  | { kind: "away"; day: string; dayLabel: string; startMin: number; endMin: number }
  | { kind: "errand"; errandKind: ErrandKind; label: string }
  | { kind: "shopping"; label: string }
  | { kind: "move"; regionId: string; regionName: string }
  | { kind: "sort"; query: string }
  | { kind: "undo" }
  | { kind: "unknown"; hint: string };

const DAY_OFFSET: Array<[RegExp, number, string]> = [
  [/모레/, 2, "모레"],
  [/내일/, 1, "내일"],
];

const TIME_RE = /(오전|오후|아침|저녁|밤|새벽|낮)?\s*(\d{1,2})(?:\s*[:시]\s*(반|\d{1,2})?\s*분?)/g;
const PM_WORD = /오후|저녁|밤|낮/;
const EVENING_CONTEXT = /약속|회식|야근|저녁|밤|술|모임|데이트/;

interface ClockToken {
  hour: number;
  minute: number;
  period: string | undefined;
}

function readClocks(text: string): ClockToken[] {
  const out: ClockToken[] = [];
  for (const m of text.matchAll(TIME_RE)) {
    const hour = Number(m[2]);
    const minute = m[3] === "반" ? 30 : m[3] ? Number(m[3]) : 0;
    if (hour > 24 || minute > 59) continue;
    out.push({ hour, minute, period: m[1] });
  }
  return out;
}

function toMinutes(t: ClockToken, eveningDefault: boolean): number {
  let h = t.hour % 24;
  if (t.period ? PM_WORD.test(t.period) && h < 12 : eveningDefault && h < 12 && h > 0) h += 12;
  if (t.period && /새벽|오전|아침/.test(t.period) && h === 12) h = 0;
  return h * 60 + t.minute;
}

function parseAway(text: string, nowTs: number): AgentCommand | null {
  const clocks = readClocks(text);
  if (clocks.length < 2) return null;
  const evening = EVENING_CONTEXT.test(text);
  const startMin = toMinutes(clocks[0], evening);
  let endMin = toMinutes(clocks[1], evening);
  // "9시부터 6시까지"처럼 끝이 앞서면 오후로 읽고, 그래도 앞서면 자정을 넘긴 일정이라 그날 끝까지로 자른다.
  if (endMin <= startMin && !clocks[1].period && clocks[1].hour < 12) endMin += 720;
  endMin = Math.min(endMin, 1440);
  if (endMin <= startMin) endMin = 1440;
  const [, offset, dayLabel] = DAY_OFFSET.find(([re]) => re.test(text)) ?? [null, 0, "오늘"];
  const base = new Date(nowTs);
  const day = dayKey(new Date(base.getFullYear(), base.getMonth(), base.getDate() + offset).getTime());
  return { kind: "away", day, dayLabel, startMin, endMin };
}

const QUESTION_RE = /어떻게|어디|뭐로|무엇|버리나|[?？]$/;
const SHOPPING_SRC = "(을|를|이|가)?\\s*(다\\s*(먹었|썼|마셨|떨어)\\S*|떨어졌\\S*|사야\\s*\\S*|사\\s*와\\S*|사와\\S*|장보기\\S*|목록에\\s*\\S*)";
const SHOPPING_TEST = new RegExp(SHOPPING_SRC);
const SHOPPING_STRIP = new RegExp(SHOPPING_SRC, "g");
const SORT_TAIL = /\s*(은|는|을|를)?\s*(어떻게|어디에|어디로|뭐로|버리는\s*(법|방법)|분리\s*배출|분리수거|버려|버리|배출)[\s\S]*$/;

function stripShopping(text: string): string {
  return text.replace(SHOPPING_STRIP, " ").replace(/\s+/g, " ").trim();
}

function findRegion(text: string, regions: RegionRef[]): RegionRef | null {
  const hits = regions.filter((r) => {
    const stem = r.sigungu.replace(/(시|군|구)$/, "");
    return text.includes(r.sigungu) || (stem.length >= 2 && text.includes(stem));
  });
  if (hits.length <= 1) return hits[0] ?? null;
  const sidoHit = hits.find((r) => text.includes(r.sido.slice(0, 2)));
  return sidoHit ?? hits.sort((a, b) => b.sigungu.length - a.sigungu.length)[0];
}

/** 기기 안에서만 해석한다. 원문은 저장하지 않고, 저장되는 이름은 개인정보를 가린 뒤 남긴다. */
export function parseAgentCommand(raw: string, nowTs: number, regions: RegionRef[]): AgentCommand {
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text) return { kind: "unknown", hint: "맡길 일을 한 줄로 적어 주세요." };
  if (/^(되돌려|되돌리기|취소|방금\s*(거|것)?\s*취소|실행\s*취소)/.test(text)) return { kind: "undo" };

  if (/이사|이사했|이사 와|옮겼/.test(text)) {
    const r = findRegion(text, regions);
    if (r) return { kind: "move", regionId: r.id, regionName: `${r.sido} ${r.sigungu}` };
    return { kind: "unknown", hint: "어느 시군구로 이사했는지 함께 적어 주세요. 예) 관악구로 이사했어" };
  }

  const away = parseAway(text, nowTs);
  if (away) return away;

  const question = QUESTION_RE.test(text);
  if (!question && /종량제\s*봉투/.test(text) && /사|떨어|없/.test(text)) {
    return { kind: "errand", errandKind: "bag", label: ERRAND_GUIDE.bag.label };
  }
  const errandKind = errandKindFromText(text);
  if (errandKind && !question) return { kind: "errand", errandKind, label: ERRAND_GUIDE[errandKind].label };

  if (!question && SHOPPING_TEST.test(text)) {
    const label = maskFreeText(stripShopping(text)).text;
    if (label) return { kind: "shopping", label };
  }

  const query = text.replace(/[?？]/g, "").replace(SORT_TAIL, "").trim();
  if (query) return { kind: "sort", query: maskFreeText(query).text };
  return { kind: "unknown", hint: "예) 오늘 저녁 7시부터 10시 반까지 약속 / 건전지 버려야 해 / 우유 다 먹었어" };
}

/* ───────── 도우미 실행 기록: 이벤트에서만 계산하고, 되돌린 실행은 표시만 바꾼다 ───────── */

type RunPayload = Extract<DomainEvent, { type: "AGENT_ACTION_RUN" }>["payload"];

export interface AgentRunRecord extends RunPayload {
  eventId: string;
  ts: number;
  undone: boolean;
}

export interface AgentLogState {
  meta: DerivedMeta;
  runs: AgentRunRecord[];
  autoRanKinds: Set<string>;
}

export function deriveAgentLog(events: DomainEvent[], nowTs = Date.now(), limit = 6): AgentLogState {
  const runs = new Map<string, AgentRunRecord>();
  const sourceIds: string[] = [];
  const autoRanKinds = new Set<string>();
  for (const ev of [...events].sort((a, b) => a.ts - b.ts)) {
    if (ev.type === "AGENT_ACTION_RUN") {
      runs.set(ev.payload.runId, { ...ev.payload, eventId: ev.id, ts: ev.ts, undone: false });
      if (ev.payload.trigger === "auto") autoRanKinds.add(`${ev.payload.kind}|${ev.payload.scope}`);
      sourceIds.push(ev.id);
    } else if (ev.type === "AGENT_ACTION_UNDONE") {
      const r = runs.get(ev.payload.runId);
      if (r) r.undone = true;
      sourceIds.push(ev.id);
    }
  }
  return {
    meta: {
      source_layer: "L0",
      source_ids: sourceIds.slice(-50),
      calc_name: "deriveAgentLog",
      calc_version: "1.0.0",
      computed_at: nowTs,
    },
    runs: [...runs.values()].sort((a, b) => b.ts - a.ts).slice(0, limit),
    autoRanKinds,
  };
}
