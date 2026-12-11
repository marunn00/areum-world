import type { CategoryId, DerivedMeta, DomainEvent, UserPrefs } from "./schemas";
import type { RegionalRuleRecord } from "./kb";
import { dayKey } from "./feedbackLoop";

export const DAILY_LIMITS = {
  BOARD_MAX_CARDS: 3,
  SNOOZE_MAX: 1,
  SNOOZE_MIN: 60,
  LOOKAHEAD_DAYS: 14,
  LABEL_MAX: 40,
};

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

/* ───────── 1. 개인정보 경계: 자유 입력은 저장 전에 코드로 가린다 ───────── */

// 놓치는 쪽(개인정보 통과)이 과잉 가림보다 비싸므로 넓게 잡는다.
const PII_PATTERNS: Array<[RegExp, string]> = [
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[이메일]"],
  // 전화·계좌·카드·주민번호: 구분자가 섞여도 숫자 7개 이상이 이어지면 가린다
  [/\+?\d(?:[\s./,()-]*\d){6,}/g, "[번호]"],
  [/(?:비번|비밀번호|암호|pin|PIN)\s*[:：]?\s*\S+/g, "[비밀번호]"],
  // 우편번호(5자리)·생년월일(6자리)
  [/\d{5,6}/g, "[번호]"],
  [/[가-힣]+(?:시|구|군)\s*[가-힣]+(?:동|읍|면|리|가)(?![가-힣])/g, "[주소]"],
  [/[가-힣A-Za-z0-9]+(?:로|길)\s*\d+(?:-\d+)?/g, "[도로명주소]"],
  [/[가-힣]+(?:동|읍|면|리)\s*\d+(?:-\d+)?/g, "[주소]"],
  [/\d+\s*(?:동|층)\s*\d+(?:\s*호)?/g, "[주소]"],
  [/\d+(?:-\d+)?\s*(?:동|층|호|단지|블록|번지|번길)/g, "[주소]"],
];

export function maskFreeText(text: string, maxLen = DAILY_LIMITS.LABEL_MAX): { text: string; masked: number } {
  let out = text.replace(/\s+/g, " ").trim();
  let masked = 0;
  for (const [re, tag] of PII_PATTERNS) {
    out = out.replace(re, () => {
      masked += 1;
      return tag;
    });
  }
  return { text: out.slice(0, maxLen), masked };
}

/* ───────── 2. 일정: 시간 창만 통과시킨다 ───────── */

export interface AwayWindow {
  day: string;
  startMin: number;
  endMin: number;
}

function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function addDays(dayStartTs: number, n: number): number {
  const d = new Date(dayStartTs);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

export function mergeWindows(windows: AwayWindow[]): AwayWindow[] {
  const byDay = new Map<string, AwayWindow[]>();
  for (const w of windows) {
    if (!(w.endMin > w.startMin)) continue;
    const list = byDay.get(w.day) ?? [];
    list.push({ day: w.day, startMin: Math.max(0, w.startMin), endMin: Math.min(1440, w.endMin) });
    byDay.set(w.day, list);
  }
  const out: AwayWindow[] = [];
  for (const day of [...byDay.keys()].sort()) {
    const list = byDay.get(day)!.sort((a, b) => a.startMin - b.startMin);
    let cur = { ...list[0] };
    for (const w of list.slice(1)) {
      if (w.startMin <= cur.endMin) cur.endMin = Math.max(cur.endMin, w.endMin);
      else {
        out.push(cur);
        cur = { ...w };
      }
    }
    out.push(cur);
  }
  return out;
}

/** 시작~끝 시각을 날짜별 시간 창으로 자른다. 범위 밖은 버린다. */
export function toAwayWindows(startTs: number, endTs: number, fromTs: number, days = DAILY_LIMITS.LOOKAHEAD_DAYS): AwayWindow[] {
  const rangeStart = startOfDay(fromTs);
  const rangeEnd = addDays(rangeStart, days);
  const s = Math.max(startTs, rangeStart);
  const e = Math.min(endTs, rangeEnd);
  if (!(e > s)) return [];
  const out: AwayWindow[] = [];
  let cursor = startOfDay(s);
  while (cursor < e) {
    const next = addDays(cursor, 1);
    const ws = Math.max(s, cursor);
    const we = Math.min(e, next);
    if (we > ws) {
      // 서머타임이 있는 시간대에서도 맞도록 경과 시간이 아니라 벽시계 시각으로 계산한다.
      const clock = (ts: number) => (ts === next ? 1440 : new Date(ts).getHours() * 60 + new Date(ts).getMinutes());
      out.push({ day: dayKey(cursor), startMin: clock(ws), endMin: clock(we) });
    }
    cursor = next;
  }
  return out;
}

function parseIcsDate(value: string): { ts: number; dateOnly: boolean } | null {
  const m = value.trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, se, z] = m;
  if (h === undefined) return { ts: new Date(+y, +mo - 1, +d).getTime(), dateOnly: true };
  const parts = [+y, +mo - 1, +d, +h, +mi, se ? +se : 0] as const;
  return { ts: z ? Date.UTC(...parts) : new Date(...parts).getTime(), dateOnly: false };
}

/**
 * .ics 파일에서 DTSTART/DTEND만 읽는다. 제목·장소·참석자·메모 줄은 읽지 않으므로 저장될 수 없다.
 * 하루 종일 일정(공휴일·생일·재택)은 외출이 아니므로 버린다.
 * TZID가 붙은 시각은 기기 시간대로 해석하고, 반복 일정(RRULE)은 첫 회만 반영한다.
 */
export function parseIcsAwayWindows(ics: string, fromTs: number, days = DAILY_LIMITS.LOOKAHEAD_DAYS): AwayWindow[] {
  const lines = ics.replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
  const windows: AwayWindow[] = [];
  let inEvent = false;
  let start: { ts: number; dateOnly: boolean } | null = null;
  let end: { ts: number; dateOnly: boolean } | null = null;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") {
      inEvent = true;
      start = end = null;
    } else if (line === "END:VEVENT") {
      if (inEvent && start && end && !start.dateOnly && !end.dateOnly) {
        windows.push(...toAwayWindows(start.ts, end.ts, fromTs, days));
      }
      inEvent = false;
    } else if (inEvent && /^DTSTART[:;]/.test(line)) {
      start = parseIcsDate(line.slice(line.lastIndexOf(":") + 1));
    } else if (inEvent && /^DTEND[:;]/.test(line)) {
      end = parseIcsDate(line.slice(line.lastIndexOf(":") + 1));
    }
  }
  return mergeWindows(windows);
}

export const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

export function parseHhmm(s: string): number | null {
  const m = s.match(/^(\d{1,2}):(\d{2})$/);
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  return +m[1] * 60 + +m[2];
}

/* ───────── 3. 일정 변동에 맞춘 배출 재조정 ───────── */

export type DisposalKind = "recycle" | "general";

export interface DisposalPlan {
  kind: DisposalKind;
  day: string;
  weekday: string;
  timeMin: number;
  shifted: boolean;
  reason: string;
}

function firstFreeMinute(fromMin: number, windows: AwayWindow[]): number {
  let t = fromMin;
  for (const w of windows) {
    if (t >= w.startMin && t < w.endMin) t = w.endMin;
  }
  return t;
}

/**
 * 같은 날 안에서 귀가 후로 미루고, 그날 집에 없으면 다음 배출 요일로 넘긴다.
 * 이미 처리한 날(closedDays)은 건너뛴다. 시각이 지나도 그날이 끝나기 전에는 오늘 배출로 남긴다.
 */
export function planDisposal(
  schedule: UserPrefs["homeSchedule"],
  kind: DisposalKind,
  awayWindows: AwayWindow[],
  nowTs: number,
  closedDays: ReadonlySet<string> = new Set()
): DisposalPlan | null {
  if (!schedule) return null;
  const days = kind === "recycle" ? schedule.recycleDays : schedule.generalDays;
  const pref = parseHhmm(schedule.recycleTime);
  if (!days.length || pref === null) return null;
  const today = startOfDay(nowTs);
  const merged = mergeWindows(awayWindows);
  let skippedWeekday: string | null = null;
  for (let d = 0; d < DAILY_LIMITS.LOOKAHEAD_DAYS; d++) {
    const dayTs = addDays(today, d);
    const weekday = WEEKDAYS[new Date(dayTs).getDay()];
    if (!days.includes(weekday)) continue;
    const key = dayKey(dayTs);
    if (closedDays.has(key)) continue;
    const t = firstFreeMinute(pref, merged.filter((w) => w.day === key));
    if (t >= 1440) {
      skippedWeekday ??= weekday;
      continue;
    }
    const movedByAway = t > pref;
    const reason = skippedWeekday
      ? `${skippedWeekday}요일은 일정과 겹쳐 ${weekday}요일로 옮겼어요`
      : movedByAway
        ? `외출 일정과 겹쳐 귀가 후 ${hhmm(t)}로 옮겼어요`
        : "평소 배출 시간이에요";
    return { kind, day: key, weekday, timeMin: t, shifted: movedByAway || skippedWeekday !== null, reason };
  }
  return null;
}

/* ───────── 4. 외출 보관함 · 장보기 목록 ───────── */

export type ErrandKind = "medicine" | "battery" | "lamp" | "bag" | "other";

export const ERRAND_GUIDE: Record<ErrandKind, { label: string; where: string }> = {
  medicine: { label: "폐의약품", where: "약국·보건소 수거함 (동네마다 달라요)" },
  battery: { label: "폐건전지", where: "주민센터·전용 수거함" },
  lamp: { label: "폐형광등", where: "전용 수거함" },
  bag: { label: "종량제 봉투 사기", where: "우리 시군구 봉투를 파는 편의점·마트" },
  other: { label: "기타 외출 일", where: "직접 적은 장소" },
};

export function errandKindFromText(text: string): ErrandKind | null {
  if (/의약품|알약|물약|연고|약봉지|^약$/.test(text)) return "medicine";
  if (/건전지|배터리/.test(text)) return "battery";
  if (/형광등/.test(text)) return "lamp";
  return null;
}

export interface DailyItem {
  id: string;
  list: "errand" | "shopping";
  label: string;
  errandKind: ErrandKind | null;
  productId: string | null;
  scanId: string | null;
  addedAt: number;
  resolvedAt: number | null;
  outcome: "done" | "removed" | null;
}

/** 목록 항목은 이 함수로만 만든다: 저장 전에 개인정보를 가린다. */
export function makeDailyItemPayload(
  list: DailyItem["list"],
  rawLabel: string,
  opts: { errandKind?: ErrandKind | null; productId?: string | null; scanId?: string | null; nowTs?: number } = {}
): Extract<DomainEvent, { type: "DAILY_ITEM_ADDED" }>["payload"] | null {
  const { text } = maskFreeText(rawLabel);
  if (!text) return null;
  const nowTs = opts.nowTs ?? Date.now();
  return {
    itemId: `di_${nowTs.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    list,
    label: text,
    errandKind: list === "errand" ? (opts.errandKind ?? "other") : null,
    productId: opts.productId ?? null,
    scanId: opts.scanId ?? null,
  };
}

export interface CardLog {
  snoozes: number;
  lastSnoozeTs: number;
  outcome: "done" | "skip" | null;
  resolvedTs: number;
}

export function isDuringOuting(windows: AwayWindow[], ts: number): boolean {
  const key = dayKey(ts);
  const min = Math.floor((ts - startOfDay(ts)) / 60_000);
  return windows.some((w) => w.day === key && min >= w.startMin && min < w.endMin);
}

export interface DailyState {
  meta: DerivedMeta;
  awayWindows: AwayWindow[];
  errands: DailyItem[];
  shopping: DailyItem[];
  doneItems: number;
  cardLog: Record<string, CardLog>;
  keptDays: number;
  lastMove: { prevRegionId: string; nextRegionId: string } | null;
}

export function deriveDailyState(events: DomainEvent[], nowTs = Date.now()): DailyState {
  const sorted = [...events].sort((a, b) => a.ts - b.ts);
  // 직접 입력과 캘린더 가져오기는 따로 덮어쓴다: 다시 가져와도 직접 넣은 외출은 남는다.
  const windowsByDaySource = new Map<string, AwayWindow[]>();
  const items = new Map<string, DailyItem>();
  const cardLog: Record<string, CardLog> = {};
  const keptDays = new Set<string>();
  const sourceIds: string[] = [];
  let lastMove: DailyState["lastMove"] = null;

  for (const ev of sorted) {
    switch (ev.type) {
      case "AWAY_WINDOWS_SET":
        windowsByDaySource.set(
          `${ev.payload.day}|${ev.payload.source}`,
          ev.payload.windows.map((w) => ({ day: ev.payload.day, ...w }))
        );
        break;
      case "REGION_CHANGED":
        if (ev.payload.prevRegionId) lastMove = { prevRegionId: ev.payload.prevRegionId, nextRegionId: ev.payload.nextRegionId };
        break;
      case "DAILY_ITEM_ADDED":
        // 백업 복원 등 다른 경로로 들어온 기록도 읽을 때 다시 가린다.
        items.set(ev.payload.itemId, {
          id: ev.payload.itemId,
          list: ev.payload.list,
          label: maskFreeText(ev.payload.label).text,
          errandKind: ev.payload.errandKind,
          productId: ev.payload.productId,
          scanId: ev.payload.scanId,
          addedAt: ev.ts,
          resolvedAt: null,
          outcome: null,
        });
        break;
      case "DAILY_ITEM_RESOLVED": {
        const it = items.get(ev.payload.itemId);
        if (!it || it.outcome) break;
        it.resolvedAt = ev.ts;
        it.outcome = ev.payload.outcome;
        // 외출 중이었는지는 완료한 그 순간에 기록한 값을 쓴다(나중에 외출 시간을 고쳐도 바뀌지 않음).
        if (it.list === "errand" && ev.payload.outcome === "done" && ev.payload.duringOuting) keptDays.add(dayKey(ev.ts));
        break;
      }
      case "BOARD_CARD_RESOLVED": {
        const log = (cardLog[ev.payload.cardId] ??= { snoozes: 0, lastSnoozeTs: 0, outcome: null, resolvedTs: 0 });
        if (ev.payload.outcome === "snooze") {
          log.snoozes += 1;
          log.lastSnoozeTs = ev.ts;
        } else {
          log.outcome = ev.payload.outcome;
          log.resolvedTs = ev.ts;
          if (ev.payload.outcome === "done" && ev.payload.cardId.startsWith("dispose:")) keptDays.add(dayKey(ev.ts));
        }
        break;
      }
      default:
        continue;
    }
    sourceIds.push(ev.id);
  }

  const allWindows = mergeWindows([...windowsByDaySource.values()].flat());
  const all = [...items.values()];
  const today = dayKey(nowTs);
  return {
    meta: {
      source_layer: "L0",
      source_ids: sourceIds.slice(-50),
      calc_name: "deriveDailyState",
      calc_version: "1.2.0",
      computed_at: nowTs,
    },
    awayWindows: allWindows.filter((w) => w.day >= today),
    errands: all.filter((i) => i.list === "errand" && !i.outcome),
    shopping: all.filter((i) => i.list === "shopping" && !i.outcome),
    doneItems: all.filter((i) => i.outcome === "done").length,
    cardLog,
    keptDays: keptDays.size,
    lastMove,
  };
}

/* ───────── 5. 오늘 판: 통 친구들이 합쳐 한 줄로 말한다 ───────── */

export interface BoardCard {
  id: string;
  owner: CategoryId | null;
  title: string;
  detail: string;
  canSnooze: boolean;
  /** 묶음 카드는 한 번에 완료하지 않고 항목별로 완료한다. */
  itemIds: string[];
  sortMin: number;
}

export interface TodayBoard {
  meta: DerivedMeta;
  briefing: string;
  cards: BoardCard[];
  plans: DisposalPlan[];
  nextOutingMin: number | null;
}

export function composeTodayBoard(prefs: UserPrefs, daily: DailyState, nowTs = Date.now()): TodayBoard {
  const today = dayKey(nowTs);
  const nowMin = Math.floor((nowTs - startOfDay(nowTs)) / 60_000);
  // 이사 뒤에는 전 동네 일정으로 알리지 않는다.
  const schedule = prefs.homeSchedule && prefs.homeSchedule.regionId === prefs.regionId ? prefs.homeSchedule : null;
  const plans = (["recycle", "general"] as const)
    .map((k) => {
      const closed = new Set(
        Object.entries(daily.cardLog)
          .filter(([id, log]) => log.outcome && id.startsWith(`dispose:${k}:`))
          .map(([id]) => id.slice(`dispose:${k}:`.length))
      );
      return planDisposal(schedule, k, daily.awayWindows, nowTs, closed);
    })
    .filter((p): p is DisposalPlan => p !== null);
  const newest = (list: DailyItem[]) => Math.max(0, ...list.map((i) => i.addedAt));
  const newestByCard = new Map<string, number>();
  const todayWindows = daily.awayWindows.filter((w) => w.day === today && w.endMin > nowMin);
  const nextOuting = todayWindows[0] ?? null;
  const nextOutingMin = nextOuting ? Math.max(nextOuting.startMin, nowMin) : null;

  const candidates: BoardCard[] = [];
  for (const p of plans.filter((p) => p.day === today)) {
    candidates.push({
      id: `dispose:${p.kind}:${p.day}`,
      owner: p.kind === "recycle" ? "pet" : "general",
      title: `${p.kind === "recycle" ? "재활용" : "종량제"} 내놓기 · ${hhmm(p.timeMin)}`,
      detail: p.reason,
      canSnooze: true,
      itemIds: [],
      sortMin: p.timeMin,
    });
  }
  if (daily.errands.length && nextOutingMin !== null) {
    candidates.push({
      id: `errand:${today}`,
      owner: null,
      title: `외출 보관함 ${daily.errands.length}건 비우기`,
      detail: `${hhmm(nextOutingMin)} 외출 길에 · ${daily.errands.map((e) => e.label).join(", ")}`,
      canSnooze: true,
      itemIds: daily.errands.map((e) => e.id),
      sortMin: nextOutingMin,
    });
  }
  if (daily.shopping.length && nextOutingMin !== null) {
    candidates.push({
      id: `shop:${today}`,
      owner: "plastic",
      title: `장보기 ${daily.shopping.length}개 챙기기`,
      detail: daily.shopping.map((s) => s.label).join(", "),
      canSnooze: true,
      itemIds: daily.shopping.map((s) => s.id),
      sortMin: nextOutingMin + 1,
    });
  }

  newestByCard.set(`errand:${today}`, newest(daily.errands));
  newestByCard.set(`shop:${today}`, newest(daily.shopping));

  // 카드 ID는 하루 동안 고정한다. 건너뛰거나 미룬 뒤 새 항목이 들어올 때만 다시 띄운다.
  const cards = candidates
    .filter((c) => {
      const log = daily.cardLog[c.id];
      if (!log) return true;
      const added = newestByCard.get(c.id) ?? 0;
      if (log.outcome) return added > log.resolvedTs;
      return added > log.lastSnoozeTs || nowTs >= log.lastSnoozeTs + DAILY_LIMITS.SNOOZE_MIN * 60_000;
    })
    .map((c) => ({ ...c, canSnooze: (daily.cardLog[c.id]?.snoozes ?? 0) < DAILY_LIMITS.SNOOZE_MAX }))
    .sort((a, b) => a.sortMin - b.sortMin)
    .slice(0, DAILY_LIMITS.BOARD_MAX_CARDS);

  const shiftedLater = plans.find((p) => p.shifted && p.day !== today);
  const parts: string[] = [];
  if (cards.length) parts.push(`오늘 할 일 ${cards.length}가지예요`);
  else parts.push("오늘은 챙길 일이 없어요");
  if (shiftedLater) parts.push(`${shiftedLater.kind === "recycle" ? "재활용" : "종량제"}은 ${shiftedLater.reason.replace(/어요$/, "고")} 미리 알려 드릴게요`);
  else if (daily.errands.length && nextOutingMin === null) parts.push(`외출 보관함 ${daily.errands.length}건은 다음 외출 때 챙겨요`);

  return {
    meta: {
      source_layer: "L1",
      source_ids: daily.meta.source_ids,
      calc_name: "composeTodayBoard",
      calc_version: "1.0.0",
      computed_at: nowTs,
    },
    briefing: `${parts.join(". ")}.`,
    cards,
    plans,
    nextOutingMin,
  };
}

/* ───────── 6. 이사: 전 동네와 달라진 규칙 ───────── */

const RULE_FIELDS: Array<[keyof RegionalRuleRecord, string]> = [
  ["recycleDay", "재활용 요일"],
  ["lifeDay", "종량제 요일"],
  ["foodDay", "음식물 요일"],
  ["exhaustPlace", "배출 장소"],
  ["noCollectDay", "배출 금지일"],
];

export function diffRegionalRules(
  prev: RegionalRuleRecord | null,
  next: RegionalRuleRecord | null
): Array<{ label: string; before: string; after: string }> {
  if (!prev || !next) return [];
  const norm = (v: unknown) => String(v ?? "").replace(/\s+/g, "");
  return RULE_FIELDS.filter(([k]) => norm(prev[k]) !== norm(next[k]))
    .slice(0, 3)
    .map(([k, label]) => ({ label, before: String(prev[k] || "정보 없음"), after: String(next[k] || "정보 없음") }));
}
