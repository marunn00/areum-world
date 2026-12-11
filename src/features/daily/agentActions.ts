import { appendEvent, updatePrefs } from "@/core/db";
import { findRegionalRule, type RegionalRulesBundle } from "@/core/regionalRules";
import type { RegionalRuleRecord } from "@/domain/kb";
import type { DomainEvent, UserPrefs } from "@/domain/schemas";
import { extractScheduleFromPublicRule } from "@/domain/agent";
import { deriveAgentLog, parseAgentCommand, type AgentRunRecord, type RegionRef } from "@/domain/agentCommand";
import { answerHowToSort } from "@/domain/agentBridge";
import { ERRAND_GUIDE, hhmm, makeDailyItemPayload, mergeWindows, type DailyItem, type DailyState } from "@/domain/daily";

export type RunPayload = Extract<DomainEvent, { type: "AGENT_ACTION_RUN" }>["payload"];
export type RunTrigger = RunPayload["trigger"];

export const TRIGGER_LABEL: Record<RunTrigger, string> = { auto: "알아서", tap: "맡김", command: "말로 맡김", agent: "에이전트" };

export interface ActionCtx {
  prefs: UserPrefs;
  daily: DailyState;
  regionalBundle: RegionalRulesBundle | null;
  events: DomainEvent[];
  showToast: (msg: string) => void;
}

// 저장이 끝나기 전 두 번 누른 경우를 막는다(화면의 disabled는 저장 뒤에야 바뀜).
const inFlight = new Set<string>();

export async function addItem(list: DailyItem["list"], label: string, opts: Parameters<typeof makeDailyItemPayload>[2] = {}) {
  const key = `${list}|${opts.scanId ?? opts.productId ?? opts.errandKind ?? label}`;
  if (inFlight.has(key)) return null;
  const payload = makeDailyItemPayload(list, label, opts);
  if (!payload) return null;
  inFlight.add(key);
  try {
    await appendEvent("DAILY_ITEM_ADDED", payload);
  } finally {
    inFlight.delete(key);
  }
  return payload;
}

export async function logRun(trigger: RunTrigger, kind: string, scope: string, summary: string, undo: RunPayload["undo"]) {
  await appendEvent("AGENT_ACTION_RUN", {
    runId: `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    trigger,
    kind,
    scope: scope.slice(0, 60),
    summary: summary.slice(0, 120),
    undo,
  });
}

const prevPrefs = (prefs: UserPrefs): Extract<NonNullable<RunPayload["undo"]>, { type: "prefs" }> => ({
  type: "prefs",
  prevRegionId: prefs.regionId,
  prevSchedule: prefs.homeSchedule,
});

export async function setRegionAction(ctx: ActionCtx, target: RegionalRuleRecord, trigger: RunTrigger): Promise<string> {
  const extracted = extractScheduleFromPublicRule(target);
  const undo = prevPrefs(ctx.prefs);
  await updatePrefs({ regionId: target.id, homeSchedule: { ...extracted, confirmedAt: Date.now() } });
  if (ctx.prefs.regionId !== target.id) {
    await appendEvent("REGION_CHANGED", { prevRegionId: ctx.prefs.regionId, nextRegionId: target.id, archivedItems: 0 });
  }
  await appendEvent("HOME_SCHEDULE_CONFIRMED", extracted);
  const summary = `${target.sido} ${target.sigungu} 공공 규칙을 읽고 배출 일정(${extracted.recycleDays.join("·")} ${extracted.recycleTime})을 맞췄어요`;
  await logRun(trigger, "region_setup", target.id, summary, undo);
  ctx.showToast(`${target.sido} ${target.sigungu} 규칙과 배출 일정을 맞췄어요.`);
  return summary;
}

export async function fillScheduleAction(ctx: ActionCtx, rule: RegionalRuleRecord, trigger: RunTrigger) {
  const extracted = extractScheduleFromPublicRule(rule);
  const undo = prevPrefs(ctx.prefs);
  await updatePrefs({ homeSchedule: { ...extracted, confirmedAt: Date.now() } });
  await appendEvent("HOME_SCHEDULE_CONFIRMED", extracted);
  await logRun(trigger, "schedule_fill", rule.id, `${rule.sigungu} 공공 규칙에서 배출 요일·시각(${extracted.recycleDays.join("·")} ${extracted.recycleTime})을 채웠어요`, undo);
}

export async function addAwayAction(ctx: ActionCtx, day: string, startMin: number, endMin: number, dayLabel: string, trigger: RunTrigger): Promise<string> {
  const prev = ctx.daily.awayWindows.filter((w) => w.day === day).map(({ startMin: s, endMin: e }) => ({ startMin: s, endMin: e }));
  const merged = mergeWindows([...prev.map((w) => ({ day, ...w })), { day, startMin, endMin }]);
  await appendEvent("AWAY_WINDOWS_SET", { day, windows: merged.map(({ startMin: s, endMin: e }) => ({ startMin: s, endMin: e })), source: "manual" });
  const summary = `${dayLabel} 외출 ${hhmm(startMin)}~${hhmm(endMin)}을 넣고 배출 시간을 다시 계산했어요`;
  await logRun(trigger, "away_set", day, summary, { type: "away", day, prevWindows: prev });
  ctx.showToast(`${dayLabel} ${hhmm(startMin)}~${hhmm(endMin)} 외출을 반영해 배출 시간을 다시 잡았어요.`);
  return summary;
}

export async function addListItemAction(
  list: DailyItem["list"],
  label: string,
  opts: Parameters<typeof makeDailyItemPayload>[2],
  trigger: RunTrigger,
  scope: string
): Promise<boolean> {
  const payload = await addItem(list, label, opts);
  if (!payload) return false;
  const where = list === "errand" ? "외출 보관함" : "장보기 목록";
  await logRun(trigger, list === "errand" ? "errand_add" : "shopping_add", scope, `${where}에 '${payload.label}' 담았어요`, { type: "item", itemId: payload.itemId });
  return true;
}

export async function undoRunAction(ctx: ActionCtx, run: AgentRunRecord): Promise<boolean> {
  if (!run.undo || run.undone) return false;
  const u = run.undo;
  if (u.type === "away") await appendEvent("AWAY_WINDOWS_SET", { day: u.day, windows: u.prevWindows, source: "manual" });
  else if (u.type === "item") await appendEvent("DAILY_ITEM_RESOLVED", { itemId: u.itemId, outcome: "removed", duringOuting: false });
  else await updatePrefs({ regionId: u.prevRegionId, homeSchedule: u.prevSchedule });
  await appendEvent("AGENT_ACTION_UNDONE", { runId: run.runId });
  ctx.showToast("방금 맡긴 일을 되돌렸어요.");
  return true;
}

export async function undoLastAction(ctx: ActionCtx): Promise<CommandOutcome> {
  const last = deriveAgentLog(ctx.events).runs.find((r) => r.undo && !r.undone);
  if (!last) return { ok: false, heard: "되돌릴 일이 없어요.", summary: "되돌릴 일이 없어요." };
  await undoRunAction(ctx, last);
  return { ok: true, heard: `되돌리기로 이해했어요 · ${last.summary}`, summary: `되돌렸어요: ${last.summary}` };
}

export interface CommandOutcome {
  ok: boolean;
  heard: string;
  summary: string;
  sortQuery?: string;
}

/** 손으로 쓴 명령과 에이전트가 보낸 명령이 같은 길로 실행된다. */
export async function executeCommandText(ctx: ActionCtx, raw: string, trigger: RunTrigger): Promise<CommandOutcome> {
  const regionRefs: RegionRef[] = (ctx.regionalBundle?.regions ?? []).map((r) => ({ id: r.id, sido: r.sido, sigungu: r.sigungu }));
  const cmd = parseAgentCommand(raw, Date.now(), regionRefs);
  switch (cmd.kind) {
    case "away": {
      const summary = await addAwayAction(ctx, cmd.day, cmd.startMin, cmd.endMin, cmd.dayLabel, trigger);
      return { ok: true, heard: `외출 일정으로 이해했어요 · ${cmd.dayLabel} ${hhmm(cmd.startMin)}~${hhmm(cmd.endMin)}`, summary };
    }
    case "errand": {
      const ok = await addListItemAction("errand", cmd.label, { errandKind: cmd.errandKind }, trigger, cmd.errandKind);
      const summary = ok ? `외출 보관함에 '${cmd.label}' 담았어요 (${ERRAND_GUIDE[cmd.errandKind].where})` : `'${cmd.label}'은 이미 외출 보관함에 있어요`;
      ctx.showToast(ok ? "외출 보관함에 담았어요. 외출하는 날 오늘 판에 같이 떠요." : "이미 외출 보관함에 있어요.");
      return { ok: true, heard: `집 앞에 못 버리는 것으로 이해했어요 · ${cmd.label} → ${ERRAND_GUIDE[cmd.errandKind].where}`, summary };
    }
    case "shopping": {
      const ok = await addListItemAction("shopping", cmd.label, {}, trigger, cmd.label);
      ctx.showToast(ok ? "장보기 목록에 담았어요." : "이미 장보기 목록에 있어요.");
      return { ok: true, heard: `다 쓴 물건으로 이해했어요 · '${cmd.label}' 장보기 목록에 추가`, summary: ok ? `장보기 목록에 '${cmd.label}' 담았어요` : `'${cmd.label}'은 이미 장보기 목록에 있어요` };
    }
    case "move": {
      const target = findRegionalRule(ctx.regionalBundle, cmd.regionId);
      if (!target) return { ok: false, heard: "그 지역 규칙을 찾지 못했어요.", summary: "그 지역 규칙을 찾지 못했어요." };
      const summary = await setRegionAction(ctx, target, trigger);
      return { ok: true, heard: `이사로 이해했어요 · ${cmd.regionName} 규칙과 일정으로 바꿔요`, summary };
    }
    case "sort":
      return { ok: true, heard: `버리는 법 질문으로 이해했어요 · '${cmd.query}' 바로 확인`, summary: answerHowToSort(cmd.query).text, sortQuery: cmd.query };
    case "undo":
      return undoLastAction(ctx);
    case "unknown":
      return { ok: false, heard: cmd.hint, summary: `이해하지 못했어요. ${cmd.hint}` };
  }
}
