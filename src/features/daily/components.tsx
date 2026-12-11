import React, { useEffect, useMemo, useRef, useState } from "react";
import { useAppStore } from "@/core/featureRegistry";
import { recClient } from "@/core/recClient";
import { useAppData } from "@/core/useAppData";
import { appendEvent, updatePrefs } from "@/core/db";
import { findRegionalRule } from "@/core/regionalRules";
import { CATS, type RegionalRuleRecord } from "@/domain/kb";
import type { DomainEvent } from "@/domain/schemas";
import { dayKey } from "@/domain/feedbackLoop";
import { extractScheduleFromPublicRule, type AgentAction } from "@/domain/agent";
import { deriveAgentLog, parseAgentCommand, type AgentRunRecord, type RegionRef } from "@/domain/agentCommand";
import {
  buildGoogleCalendarTemplateUrl,
  buildIcsExportContent,
  clearGoogleSession,
  consumeGoogleOAuthCallbackFromWindow,
  createGoogleCalendarEvent,
  deleteGoogleCalendarEvent,
  fetchGoogleCalendarEvents,
  fetchIcalUrlEvents,
  getRedirectUri,
  getSavedGoogleClientId,
  googleEventsToAwayWindows,
  loadGoogleSession,
  loadLocalEditableEvents,
  parseIcsEditableEvents,
  parsePastedCalendarText,
  saveGoogleClientId,
  saveLocalEditableEvents,
  startGoogleCalendarLogin,
  updateGoogleCalendarEvent,
  type EditableCalendarEvent,
  type GoogleOAuthSession,
} from "@/domain/googleCalendar";
import {
  DAILY_LIMITS,
  ERRAND_GUIDE,
  diffRegionalRules,
  errandKindFromText,
  hhmm,
  isDuringOuting,
  makeDailyItemPayload,
  maskFreeText,
  mergeWindows,
  parseHhmm,
  parseIcsAwayWindows,
  type AwayWindow,
  type BoardCard,
  type DailyItem,
  type ErrandKind,
} from "@/domain/daily";

// 저장이 끝나기 전 두 번 누른 경우를 막는다(화면의 disabled는 저장 뒤에야 바뀜).
const inFlight = new Set<string>();

async function addItem(list: DailyItem["list"], label: string, opts: Parameters<typeof makeDailyItemPayload>[2] = {}) {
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

async function resolveItemWith(id: string, outcome: "done" | "removed", windows: AwayWindow[]) {
  await appendEvent("DAILY_ITEM_RESOLVED", { itemId: id, outcome, duringOuting: isDuringOuting(windows, Date.now()) });
}

type RunPayload = Extract<DomainEvent, { type: "AGENT_ACTION_RUN" }>["payload"];
type RunTrigger = RunPayload["trigger"];

async function logRun(trigger: RunTrigger, kind: string, scope: string, summary: string, undo: RunPayload["undo"]) {
  await appendEvent("AGENT_ACTION_RUN", {
    runId: `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    trigger,
    kind,
    scope: scope.slice(0, 60),
    summary: summary.slice(0, 120),
    undo,
  });
}

const TRIGGER_LABEL: Record<RunTrigger, string> = { auto: "알아서", tap: "맡김", command: "말로 맡김" };
const COMMAND_EXAMPLES = ["오늘 저녁 7시부터 10시 반까지 약속", "건전지 버려야 해", "우유 다 먹었어", "아이스팩 어떻게 버려?"];

/* ───────── 홈: AI 분리배출 에이전트 & 오늘 판 ───────── */
export const TodayBoardCard: React.FC<{ onRunDemoPile?: () => void; onSortQuery?: (query: string) => void }> = ({ onRunDemoPile, onSortQuery }) => {
  const { board, daily, prefs, publicRule, regionalBundle, agent, events } = useAppData();
  const showToast = useAppStore((s) => s.showToast);
  const setTab = useAppStore((s) => s.setTab);
  const [open, setOpen] = useState(true);
  const [traceOpen, setTraceOpen] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [command, setCommand] = useState("");
  const [heard, setHeard] = useState<string | null>(null);
  const autoRunning = useRef(false);

  const agentLog = useMemo(() => deriveAgentLog(events), [events]);
  const regionRefs = useMemo<RegionRef[]>(
    () => (regionalBundle?.regions ?? []).map((r) => ({ id: r.id, sido: r.sido, sigungu: r.sigungu })),
    [regionalBundle]
  );
  const itemsById = new Map([...daily.errands, ...daily.shopping].map((i) => [i.id, i]));
  const prevPrefs = (): Extract<NonNullable<RunPayload["undo"]>, { type: "prefs" }> => ({
    type: "prefs",
    prevRegionId: prefs.regionId,
    prevSchedule: prefs.homeSchedule,
  });

  const setRegion = async (target: RegionalRuleRecord, trigger: RunTrigger) => {
    const extracted = extractScheduleFromPublicRule(target);
    const undo = prevPrefs();
    await updatePrefs({ regionId: target.id, homeSchedule: { ...extracted, confirmedAt: Date.now() } });
    if (prefs.regionId !== target.id) {
      await appendEvent("REGION_CHANGED", { prevRegionId: prefs.regionId, nextRegionId: target.id, archivedItems: 0 });
    }
    await appendEvent("HOME_SCHEDULE_CONFIRMED", extracted);
    await logRun(trigger, "region_setup", target.id, `${target.sido} ${target.sigungu} 공공 규칙을 읽고 배출 일정(${extracted.recycleDays.join("·")} ${extracted.recycleTime})을 맞췄어요`, undo);
    showToast(`${target.sido} ${target.sigungu} 규칙과 배출 일정을 맞췄어요.`);
  };

  const fillSchedule = async (rule: RegionalRuleRecord, trigger: RunTrigger) => {
    const extracted = extractScheduleFromPublicRule(rule);
    const undo = prevPrefs();
    await updatePrefs({ homeSchedule: { ...extracted, confirmedAt: Date.now() } });
    await appendEvent("HOME_SCHEDULE_CONFIRMED", extracted);
    await logRun(trigger, "schedule_fill", rule.id, `${rule.sigungu} 공공 규칙에서 배출 요일·시각(${extracted.recycleDays.join("·")} ${extracted.recycleTime})을 채웠어요`, undo);
  };

  const addAway = async (day: string, startMin: number, endMin: number, dayLabel: string, trigger: RunTrigger) => {
    const prev = daily.awayWindows.filter((w) => w.day === day).map(({ startMin: s, endMin: e }) => ({ startMin: s, endMin: e }));
    const merged = mergeWindows([...prev.map((w) => ({ day, ...w })), { day, startMin, endMin }]);
    await appendEvent("AWAY_WINDOWS_SET", { day, windows: merged.map(({ startMin: s, endMin: e }) => ({ startMin: s, endMin: e })), source: "manual" });
    await logRun(trigger, "away_set", day, `${dayLabel} 외출 ${hhmm(startMin)}~${hhmm(endMin)}을 넣고 배출 시간을 다시 계산했어요`, { type: "away", day, prevWindows: prev });
    showToast(`${dayLabel} ${hhmm(startMin)}~${hhmm(endMin)} 외출을 반영해 배출 시간을 다시 잡았어요.`);
  };

  const addListItem = async (list: DailyItem["list"], label: string, opts: Parameters<typeof makeDailyItemPayload>[2], trigger: RunTrigger, scope: string) => {
    const payload = await addItem(list, label, opts);
    if (!payload) return false;
    const where = list === "errand" ? "외출 보관함" : "장보기 목록";
    await logRun(trigger, list === "errand" ? "errand_add" : "shopping_add", scope, `${where}에 '${payload.label}' 담았어요`, { type: "item", itemId: payload.itemId });
    return true;
  };

  const undoRun = async (run: AgentRunRecord) => {
    if (!run.undo || run.undone) return;
    const u = run.undo;
    if (u.type === "away") await appendEvent("AWAY_WINDOWS_SET", { day: u.day, windows: u.prevWindows, source: "manual" });
    else if (u.type === "item") await appendEvent("DAILY_ITEM_RESOLVED", { itemId: u.itemId, outcome: "removed", duringOuting: false });
    else await updatePrefs({ regionId: u.prevRegionId, homeSchedule: u.prevSchedule });
    await appendEvent("AGENT_ACTION_UNDONE", { runId: run.runId });
    showToast("방금 맡긴 일을 되돌렸어요.");
  };

  // 되돌릴 수 있고 사용자가 이미 고른 정보만 쓰는 일은 묻지 않고 처리한다. 한 번 되돌린 자동 처리는 다시 하지 않는다.
  useEffect(() => {
    if (!prefs.agentAutopilot || autoRunning.current || busyId) return;
    autoRunning.current = true;
    const task = (async () => {
      if (publicRule && prefs.regionId === publicRule.id && prefs.homeSchedule?.regionId !== publicRule.id && !agentLog.autoRanKinds.has(`schedule_fill|${publicRule.id}`)) {
        await fillSchedule(publicRule, "auto");
        return;
      }
      const lastScan = [...events].reverse().find((e) => e.type === "SCAN_RECORDED");
      if (lastScan?.type !== "SCAN_RECORDED" || lastScan.payload.category !== "special" || Date.now() - lastScan.ts > 10 * 60_000) return;
      const kind = errandKindFromText(lastScan.payload.inputText || lastScan.payload.item);
      if (!kind || agentLog.autoRanKinds.has(`errand_add|${lastScan.id}`)) return;
      if (daily.errands.some((i) => i.scanId === lastScan.id || i.errandKind === kind)) return;
      await addListItem("errand", ERRAND_GUIDE[kind].label, { errandKind: kind, scanId: lastScan.id }, "auto", lastScan.id);
    })();
    void task.finally(() => {
      autoRunning.current = false;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs.agentAutopilot, prefs.regionId, prefs.homeSchedule?.regionId, publicRule?.id, events.length]);

  const submitCommand = async (raw: string) => {
    const cmd = parseAgentCommand(raw, Date.now(), regionRefs);
    setBusyId("command");
    try {
      switch (cmd.kind) {
        case "away":
          setHeard(`외출 일정으로 이해했어요 · ${cmd.dayLabel} ${hhmm(cmd.startMin)}~${hhmm(cmd.endMin)}`);
          await addAway(cmd.day, cmd.startMin, cmd.endMin, cmd.dayLabel, "command");
          break;
        case "errand": {
          setHeard(`집 앞에 못 버리는 것으로 이해했어요 · ${cmd.label} → ${ERRAND_GUIDE[cmd.errandKind].where}`);
          const ok = await addListItem("errand", cmd.label, { errandKind: cmd.errandKind }, "command", cmd.errandKind);
          showToast(ok ? `외출 보관함에 담았어요. 외출하는 날 오늘 판에 같이 떠요.` : "이미 외출 보관함에 있어요.");
          break;
        }
        case "shopping": {
          setHeard(`다 쓴 물건으로 이해했어요 · '${cmd.label}' 장보기 목록에 추가`);
          const ok = await addListItem("shopping", cmd.label, {}, "command", cmd.label);
          showToast(ok ? "장보기 목록에 담았어요." : "이미 장보기 목록에 있어요.");
          break;
        }
        case "move": {
          const target = findRegionalRule(regionalBundle, cmd.regionId);
          if (!target) break;
          setHeard(`이사로 이해했어요 · ${cmd.regionName} 규칙과 일정으로 바꿔요`);
          await setRegion(target, "command");
          break;
        }
        case "sort":
          setHeard(`버리는 법 질문으로 이해했어요 · '${cmd.query}' 바로 확인`);
          onSortQuery?.(cmd.query);
          break;
        case "undo": {
          const last = agentLog.runs.find((r) => r.undo && !r.undone);
          setHeard(last ? `되돌리기로 이해했어요 · ${last.summary}` : "되돌릴 일이 없어요.");
          if (last) await undoRun(last);
          break;
        }
        case "unknown":
          setHeard(cmd.hint);
          return;
      }
      setCommand("");
    } finally {
      setBusyId(null);
    }
  };

  const resolve = async (card: BoardCard, outcome: "done" | "snooze" | "skip") => {
    await appendEvent("BOARD_CARD_RESOLVED", { cardId: card.id, outcome });
    if (outcome === "done") {
      showToast("약속을 지켰어요. 마당에 기록했어요.");
    } else if (outcome === "snooze") {
      showToast(`${DAILY_LIMITS.SNOOZE_MIN}분 뒤에 한 번만 다시 알려 드릴게요.`);
    }
  };

  const runAction = async (action: AgentAction) => {
    if (busyId) return;
    setBusyId(action.id);
    try {
      switch (action.kind) {
        case "auto_setup_top_region": {
          const target = findRegionalRule(regionalBundle, action.regionId ?? null) ?? regionalBundle?.regions[0] ?? null;
          if (!target) {
            setTab("local");
            return;
          }
          await setRegion(target, "tap");
          break;
        }
        case "auto_fill_schedule": {
          if (!publicRule) {
            setTab("local");
            return;
          }
          await fillSchedule(publicRule, "tap");
          showToast(`${publicRule.sigungu} 공공 규칙으로 배출 일정을 채웠어요.`);
          break;
        }
        case "simulate_evening_outing":
          await addAway(dayKey(Date.now()), 19 * 60, 22 * 60 + 30, "오늘", "tap");
          break;
        case "run_demo_pile":
          onRunDemoPile?.();
          break;
        case "review_exceptions":
        case "open_learn":
          setTab("learn");
          break;
        case "open_graduation":
          setTab("room");
          break;
        case "open_local":
        case "open_errands":
          setTab("local");
          break;
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="card agent-card" aria-label="오늘 판">
      <div className="agent-head">
        <div className="row nowrap" style={{ gap: 8, minWidth: 0 }}>
          <span className={`agent-pulse ${agent.mode}`} aria-hidden="true" />
          <div style={{ minWidth: 0 }}>
            <div className="agent-eyebrow">알아서 챙기는 도우미</div>
            <div className="agent-title">오늘 판</div>
          </div>
        </div>
        <div className="row nowrap" style={{ gap: 6, flexShrink: 0 }}>
          <span className={`pill ${agent.mode === "action_needed" ? "warn" : "ok"}`}>{agent.modeLabel}</span>
          <button type="button" className="btn sm" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? "접기" : "펼치기"}
          </button>
        </div>
      </div>

      <div className="agent-meta-row">
        <span className="agent-chip ok">약속 지킨 날 {daily.keptDays}일</span>
        <span className="agent-chip">{publicRule ? `${publicRule.sido} ${publicRule.sigungu}` : "전국 공통 대기"}</span>
        <button
          type="button"
          className={`agent-chip agent-auto-toggle${prefs.agentAutopilot ? " ok" : ""}`}
          aria-pressed={prefs.agentAutopilot}
          onClick={() => void updatePrefs({ agentAutopilot: !prefs.agentAutopilot })}
        >
          알아서 처리 {prefs.agentAutopilot ? "켜짐" : "꺼짐"}
        </button>
      </div>

      <p className="agent-headline">{agent.headline}</p>

      <form
        className="agent-command"
        onSubmit={(e) => {
          e.preventDefault();
          if (command.trim() && !busyId) void submitCommand(command);
        }}
      >
        <label htmlFor="agent-command-input" className="agent-section-lbl">말로 맡기기 · 인터넷 없이 이 기기에서 해석해요</label>
        <div className="row nowrap" style={{ gap: 6 }}>
          <input
            id="agent-command-input"
            className="input-box sp"
            type="text"
            value={command}
            maxLength={80}
            onChange={(e) => setCommand(e.target.value)}
            placeholder="예: 오늘 저녁 7시부터 10시 반까지 약속"
            autoComplete="off"
          />
          <button type="submit" className="btn dark" style={{ flexShrink: 0 }} disabled={!command.trim() || busyId !== null}>
            맡기기
          </button>
        </div>
        <div className="chips agent-examples" aria-label="맡기기 예시">
          {COMMAND_EXAMPLES.map((ex) => (
            <button key={ex} type="button" className="chip" disabled={busyId !== null} onClick={() => void submitCommand(ex)}>
              {ex}
            </button>
          ))}
        </div>
        {heard && (
          <p className="agent-heard" role="status" aria-live="polite">
            {heard}
          </p>
        )}
      </form>

      {open && (
        <>
          <div className="agent-trace-wrap">
            <div className="row" style={{ justifyContent: "space-between", marginBottom: traceOpen ? 6 : 0 }}>
              <span className="agent-section-lbl">지금 살펴본 내용 · 감지 → 판단 → 조치</span>
              <button type="button" className="quiet-link" style={{ minHeight: 28, padding: "2px 4px" }} onClick={() => setTraceOpen((v) => !v)}>
                {traceOpen ? "접기" : "근거 보기"}
              </button>
            </div>
            {traceOpen && (
              <div className="agent-trace-list">
                {agent.trace.map((step) => (
                  <div key={step.phase} className="agent-trace-item">
                    <span className={`agent-step-tag phase-${step.phase}`}>{step.phase}</span>
                    <span className="agent-trace-text">{step.detail}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {agent.actions.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <div className="agent-section-lbl" style={{ marginBottom: 6 }}>바로 맡기기</div>
              <div className="agent-action-list">
                {agent.actions.map((act) => (
                  <button
                    key={act.id}
                    type="button"
                    className={`agent-action-btn${act.primary ? " pri" : ""}`}
                    disabled={busyId !== null}
                    onClick={() => void runAction(act)}
                  >
                    <div className="sp" style={{ minWidth: 0, textAlign: "left" }}>
                      <div className="row" style={{ gap: 6, marginBottom: 2 }}>
                        <span className="agent-act-badge">{act.badge}</span>
                        <b style={{ fontSize: 13.5 }}>{act.title}</b>
                      </div>
                      <div className="tiny" style={{ margin: 0 }}>{act.reason}</div>
                    </div>
                    <span className="agent-act-go" aria-hidden="true">{busyId === act.id ? "…" : "바로 실행"}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {agentLog.runs.length > 0 && (
            <div className="agent-log-box" aria-label="도우미가 한 일">
              <div className="agent-section-lbl" style={{ marginBottom: 4 }}>도우미가 한 일 · 이 기기에 기록</div>
              {agentLog.runs.map((run) => (
                <div key={run.runId} className={`agent-log-row${run.undone ? " undone" : ""}`}>
                  <span className="agent-log-time">{hhmm(new Date(run.ts).getHours() * 60 + new Date(run.ts).getMinutes())}</span>
                  <span className={`agent-act-badge trig-${run.trigger}`}>{TRIGGER_LABEL[run.trigger]}</span>
                  <span className="sp" style={{ minWidth: 0 }}>{run.summary}</span>
                  {run.undo && !run.undone && (
                    <button type="button" className="quiet-link" style={{ flexShrink: 0, minHeight: 32 }} onClick={() => void undoRun(run)}>
                      되돌리기
                    </button>
                  )}
                  {run.undone && <span className="tiny" style={{ margin: 0, flexShrink: 0 }}>되돌림</span>}
                </div>
              ))}
            </div>
          )}

          {board.cards.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <div className="agent-section-lbl" style={{ marginBottom: 4 }}>오늘 판 실행 목록 · {board.briefing}</div>
              {board.cards.map((c) => (
                <div key={c.id} className="board-task-card">
                  <div className="row nowrap">
                    <span aria-hidden="true" style={{ fontSize: 20 }}>{c.owner ? CATS[c.owner].icon : "🎒"}</span>
                    <div className="sp" style={{ minWidth: 0 }}>
                      <b style={{ fontSize: 14 }}>{c.title}</b>
                      <div className="tiny" style={{ overflowWrap: "anywhere", margin: "2px 0 0" }}>{c.detail}</div>
                    </div>
                  </div>
                  {c.itemIds.length > 0 && (
                    <ItemRows items={c.itemIds.map((id) => itemsById.get(id)).filter((i): i is DailyItem => !!i)} empty="" />
                  )}
                  <div className="row" style={{ marginTop: 8 }}>
                    {c.itemIds.length === 0 && (
                      <button type="button" className="btn pri sm" onClick={() => void resolve(c, "done")}>완료</button>
                    )}
                    {c.canSnooze && (
                      <button type="button" className="btn sm" onClick={() => void resolve(c, "snooze")}>
                        {DAILY_LIMITS.SNOOZE_MIN}분 뒤 다시
                      </button>
                    )}
                    <button type="button" className="btn sm" onClick={() => void resolve(c, "skip")}>오늘은 건너뛰기</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
};

/* ───────── 홈 스캔 결과: 일상으로 이어 주는 원탭 버튼 ───────── */
export const ScanDailyLinks: React.FC<{ inputText: string; category: string | null; scanId: string; productId: string | null }> = ({
  inputText,
  category,
  scanId,
  productId,
}) => {
  const showToast = useAppStore((s) => s.showToast);
  const setTab = useAppStore((s) => s.setTab);
  const { daily } = useAppData();
  const errandAdded = daily.errands.some((i) => i.scanId === scanId);
  const shoppingAdded = daily.shopping.some((i) => i.scanId === scanId || (productId !== null && i.productId === productId));
  const [productName, setProductName] = useState<string | null>(null);
  useEffect(() => {
    setProductName(null);
    if (!productId) return;
    let alive = true;
    recClient
      .getByIds([productId])
      .then((list) => alive && setProductName(list[0]?.name ?? null))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [productId]);
  const errandKind: ErrandKind | null = category === "special" ? (errandKindFromText(inputText) ?? "other") : null;

  return (
    <div className="row" style={{ marginTop: 8 }}>
      {errandKind && (
        <button
          type="button"
          className="btn sm"
          disabled={errandAdded}
          onClick={async () => {
            await addItem("errand", errandKind === "other" ? inputText : ERRAND_GUIDE[errandKind].label, { errandKind, scanId });
            showToast(`외출 보관함에 담았어요. ${ERRAND_GUIDE[errandKind].where}`);
          }}
        >
          {errandAdded ? "외출 보관함에 있음" : "🎒 외출 보관함에 담기"}
        </button>
      )}
      {productId && productName && (
        <button
          type="button"
          className="btn sm"
          disabled={shoppingAdded}
          onClick={async () => {
            await addItem("shopping", productName, { productId, scanId });
            showToast("장보기 목록에 담았어요.");
          }}
        >
          {shoppingAdded ? "장보기에 있음" : "🛒 다 먹었어요 · 장보기에 담기"}
        </button>
      )}
      {productId && (
        <button type="button" className="btn sm" onClick={() => setTab("rec")}>
          덜 짜고 덜 단 대안 보기
        </button>
      )}
    </div>
  );
};

/* ───────── 신상·영양: 장보기 목록 ───────── */
export const AddToShoppingButton: React.FC<{ productId: string; name: string }> = ({ productId, name }) => {
  const showToast = useAppStore((s) => s.showToast);
  const { daily } = useAppData();
  const already = daily.shopping.some((s) => s.productId === productId);
  return (
    <button
      type="button"
      className="btn sm"
      disabled={already}
      onClick={async () => {
        await addItem("shopping", name, { productId });
        showToast("장보기 목록에 담았어요.");
      }}
    >
      {already ? "장보기에 있음" : "🛒 장보기에 담기"}
    </button>
  );
};

export const ShoppingListCard: React.FC = () => {
  const { daily } = useAppData();
  const [text, setText] = useState("");
  const showToast = useAppStore((s) => s.showToast);

  const submit = async () => {
    const res = await addItem("shopping", text);
    if (!res) return;
    if (maskFreeText(text).masked > 0) showToast("개인정보로 보이는 부분은 가리고 저장했어요.");
    setText("");
  };

  return (
    <section className="card" aria-label="장보기 목록">
      <div className="card-h">
        <span>장보기 목록</span>
        <span className="pill">{daily.shopping.length}개</span>
      </div>
      <p className="tiny">외출 일정이 있는 날 오늘 판에 함께 떠요. 이 기기에만 저장돼요.</p>
      <div className="row nowrap" style={{ marginBottom: 8 }}>
        <input
          className="input-box sp"
          style={{ minWidth: 0 }}
          type="text"
          maxLength={DAILY_LIMITS.LABEL_MAX}
          placeholder="예: 두부, 무라벨 생수"
          aria-label="장보기 항목"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void submit()}
        />
        <button type="button" className="btn pri" onClick={() => void submit()}>담기</button>
      </div>
      <ItemRows items={daily.shopping} empty="아직 담은 게 없어요. 스캔한 포장 식품이나 대안 제품에서 바로 담을 수도 있어요." />
    </section>
  );
};

const ItemRows: React.FC<{ items: DailyItem[]; empty: string }> = ({ items, empty }) => {
  const { daily } = useAppData();
  const resolveItem = (id: string, outcome: "done" | "removed") => resolveItemWith(id, outcome, daily.awayWindows);
  return items.length === 0 ? (
    <p className="sub-text" style={{ margin: 0 }}>{empty}</p>
  ) : (
    <>
      {items.map((it) => (
        <div key={it.id} className="row nowrap" style={{ minHeight: 44, borderBottom: "1px solid var(--line)" }}>
          <div className="sp" style={{ minWidth: 0, overflowWrap: "anywhere" }}>
            {it.label}
            {it.errandKind && it.errandKind !== "other" && <div className="tiny">{ERRAND_GUIDE[it.errandKind].where}</div>}
          </div>
          <button type="button" className="btn sm pri" aria-label={`${it.label} 완료`} onClick={() => void resolveItem(it.id, "done")}>완료</button>
          <button type="button" className="btn sm" aria-label={`${it.label} 지우기`} onClick={() => void resolveItem(it.id, "removed")}>지우기</button>
        </div>
      ))}
    </>
  );
};

/* ───────── 동네: 외출·일정 + 구글 캘린더 OAuth 연동·직접 편집 ───────── */
export const OutingScheduleCard: React.FC = () => {
  const { daily, board } = useAppData();
  const showToast = useAppStore((s) => s.showToast);
  const fileRef = useRef<HTMLInputElement>(null);
  const [from, setFrom] = useState("09:00");
  const [to, setTo] = useState("19:00");

  const [panelOpen, setPanelOpen] = useState(false);
  const [importMode, setImportMode] = useState<"quick" | "ical" | "oauth">("quick");
  const [pasteText, setPasteText] = useState("");
  const [icalUrl, setIcalUrl] = useState("");
  const [clientId, setClientId] = useState(() => getSavedGoogleClientId());
  const [showClientSetup, setShowClientSetup] = useState(false);
  const [gSession, setGSession] = useState<GoogleOAuthSession | null>(() => loadGoogleSession());
  const [calEvents, setCalEvents] = useState<EditableCalendarEvent[]>(() => loadLocalEditableEvents());
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftEdit, setDraftEdit] = useState<EditableCalendarEvent | null>(null);
  const [newSummary, setNewSummary] = useState("재활용 분리배출");
  const [newDay, setNewDay] = useState(() => dayKey(Date.now()));
  const [newStart, setNewStart] = useState("20:00");
  const [newEnd, setNewEnd] = useState("20:30");

  const today = dayKey(Date.now());
  const todayWindows = daily.awayWindows.filter((w) => w.day === today);

  const syncEventsToAwayWindows = async (events: EditableCalendarEvent[], source: "google" | "manual") => {
    const now = Date.now();
    const windows = googleEventsToAwayWindows(events);
    const base = new Date(now);
    for (let d = 0; d < DAILY_LIMITS.LOOKAHEAD_DAYS; d++) {
      const day = dayKey(new Date(base.getFullYear(), base.getMonth(), base.getDate() + d).getTime());
      const own = windows.filter((w) => w.day === day).map(({ startMin, endMin }) => ({ startMin, endMin }));
      await appendEvent("AWAY_WINDOWS_SET", { day, windows: own, source });
    }
  };

  const pullGoogleEvents = async (session: GoogleOAuthSession, silent = false) => {
    setSyncing(true);
    setSyncError(null);
    try {
      const list = await fetchGoogleCalendarEvents(session.accessToken);
      setCalEvents(list);
      await syncEventsToAwayWindows(list, "google");
      if (!silent) showToast(`구글 캘린더에서 ${list.length}개 일정을 가져와 반영했어요.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "구글 캘린더를 불러오지 못했어요.";
      setSyncError(msg);
      if (msg.includes("401")) {
        clearGoogleSession();
        setGSession(null);
      }
    } finally {
      setSyncing(false);
    }
  };

  // Detect return from Google OAuth 2.0 login redirect (#access_token=...)
  useEffect(() => {
    const callbackSession = consumeGoogleOAuthCallbackFromWindow();
    if (callbackSession) {
      setGSession(callbackSession);
      setPanelOpen(true);
      void pullGoogleEvents(callbackSession);
    } else if (gSession) {
      void pullGoogleEvents(gSession, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const launchGoogleLogin = () => {
    setSyncError(null);
    const res = startGoogleCalendarLogin(clientId);
    if (!res.ok) {
      setShowClientSetup(true);
      setSyncError(res.error);
      return;
    }
    window.location.assign(res.url);
  };

  const disconnectGoogle = () => {
    clearGoogleSession();
    setGSession(null);
    setCalEvents(loadLocalEditableEvents());
    showToast("구글 캘린더 연결을 해제했어요.");
  };

  const startEdit = (ev: EditableCalendarEvent) => {
    setEditingId(ev.id);
    setDraftEdit({ ...ev });
  };

  const saveEdit = async () => {
    if (!draftEdit) return;
    const s = parseHhmm(draftEdit.startTime);
    const e = parseHhmm(draftEdit.endTime);
    if (s === null || e === null || e <= s) {
      showToast("시작 시각보다 종료 시각이 늦어야 해요.");
      return;
    }
    setSyncing(true);
    setSyncError(null);
    try {
      let updated = draftEdit;
      if (gSession && draftEdit.origin === "google") {
        updated = await updateGoogleCalendarEvent(gSession.accessToken, draftEdit);
      }
      const next = calEvents.map((c) => (c.id === updated.id ? updated : c));
      setCalEvents(next);
      if (!gSession) saveLocalEditableEvents(next);
      await syncEventsToAwayWindows(next, gSession ? "google" : "manual");
      setEditingId(null);
      setDraftEdit(null);
      showToast(gSession ? "구글 캘린더에 바로 수정 반영했어요." : "일정을 수정하고 배출 시간을 다시 계산했어요.");
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : "일정 수정에 실패했어요.");
    } finally {
      setSyncing(false);
    }
  };

  const addCalendarEvent = async () => {
    const s = parseHhmm(newStart);
    const e = parseHhmm(newEnd);
    if (!newSummary.trim() || s === null || e === null || e <= s) {
      showToast("일정 제목과 올바른 시작·종료 시각을 입력해 주세요.");
      return;
    }
    setSyncing(true);
    setSyncError(null);
    try {
      const created: EditableCalendarEvent = gSession
        ? await createGoogleCalendarEvent(gSession.accessToken, {
            summary: newSummary.trim(),
            day: newDay,
            startTime: newStart,
            endTime: newEnd,
          })
        : {
            id: `loc_${Date.now().toString(36)}`,
            summary: newSummary.trim(),
            day: newDay,
            startTime: newStart,
            endTime: newEnd,
            origin: "local",
          };
      const next = [...calEvents, created].sort((a, b) => `${a.day}${a.startTime}`.localeCompare(`${b.day}${b.startTime}`));
      setCalEvents(next);
      if (!gSession) saveLocalEditableEvents(next);
      await syncEventsToAwayWindows(next, gSession ? "google" : "manual");
      showToast(gSession ? "구글 캘린더에 새 일정을 등록했어요." : "일정을 추가하고 배출 시간을 반영했어요.");
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : "일정 등록에 실패했어요.");
    } finally {
      setSyncing(false);
    }
  };

  const removeCalendarEvent = async (ev: EditableCalendarEvent) => {
    setSyncing(true);
    setSyncError(null);
    try {
      if (gSession && ev.origin === "google") {
        await deleteGoogleCalendarEvent(gSession.accessToken, ev.id);
      }
      const next = calEvents.filter((c) => c.id !== ev.id);
      setCalEvents(next);
      if (!gSession) saveLocalEditableEvents(next);
      await syncEventsToAwayWindows(next, gSession ? "google" : "manual");
      showToast(gSession ? "구글 캘린더에서 일정을 삭제했어요." : "일정을 삭제했어요.");
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : "일정 삭제에 실패했어요.");
    } finally {
      setSyncing(false);
    }
  };

  const saveToday = async () => {
    const s = parseHhmm(from);
    const e = parseHhmm(to);
    if (s === null || e === null || e <= s) {
      showToast("나가는 시간보다 돌아오는 시간이 늦어야 해요.");
      return;
    }
    const merged = mergeWindows([...todayWindows, { day: today, startMin: s, endMin: e }]);
    await appendEvent("AWAY_WINDOWS_SET", { day: today, windows: merged.map(({ startMin, endMin }) => ({ startMin, endMin })), source: "manual" });
    showToast("오늘 외출 시간을 반영했어요.");
  };

  const importIcs = async (file: File | undefined) => {
    if (!file) return;
    const raw = await file.text();
    const now = Date.now();
    const parsedEditable = parseIcsEditableEvents(raw, now);
    if (parsedEditable.length > 0) {
      const mergedList = [...calEvents.filter((c) => c.origin === "google"), ...parsedEditable].sort((a, b) =>
        `${a.day}${a.startTime}`.localeCompare(`${b.day}${b.startTime}`)
      );
      setCalEvents(mergedList);
      saveLocalEditableEvents(mergedList);
      await syncEventsToAwayWindows(mergedList, "manual");
      if (fileRef.current) fileRef.current.value = "";
      showToast(`캘린더 파일에서 ${parsedEditable.length}개 일정을 가져왔어요. 아래에서 바로 수정할 수 있어요.`);
      return;
    }
    const windows = parseIcsAwayWindows(raw, now);
    const days = [...new Set(windows.map((w) => w.day))];
    const base = new Date(now);
    for (let d = 0; d < DAILY_LIMITS.LOOKAHEAD_DAYS; d++) {
      const day = dayKey(new Date(base.getFullYear(), base.getMonth(), base.getDate() + d).getTime());
      const own = windows.filter((w) => w.day === day).map(({ startMin, endMin }) => ({ startMin, endMin }));
      await appendEvent("AWAY_WINDOWS_SET", { day, windows: own, source: "ics" });
    }
    if (fileRef.current) fileRef.current.value = "";
    showToast(days.length ? `${days.length}일치 외출 시간을 캘린더에서 가져왔어요.` : "앞으로 2주 안의 일정이 없어요.");
  };

  const importFromPaste = async () => {
    setSyncError(null);
    const parsed = parsePastedCalendarText(pasteText);
    if (parsed.length === 0) {
      setSyncError("날짜와 시간 범위를 찾지 못했어요. 예: '내일 오후 7시 반부터 10시 저녁 약속' 또는 '12/13 19:00~21:30 모임'");
      return;
    }
    const next = [...calEvents, ...parsed].sort((a, b) => `${a.day}${a.startTime}`.localeCompare(`${b.day}${b.startTime}`));
    setCalEvents(next);
    if (!gSession) saveLocalEditableEvents(next);
    await syncEventsToAwayWindows(next, gSession ? "google" : "manual");
    setPasteText("");
    showToast(`복사한 일정 ${parsed.length}건을 바로 가져와 반영했어요.`);
  };

  const importFromIcalUrl = async () => {
    setSyncing(true);
    setSyncError(null);
    try {
      const parsed = await fetchIcalUrlEvents(icalUrl);
      if (parsed.length === 0) {
        setSyncError("앞으로 2주 안의 일정이 비어 있어요.");
        return;
      }
      const next = [...calEvents.filter((c) => c.origin === "google"), ...parsed].sort((a, b) =>
        `${a.day}${a.startTime}`.localeCompare(`${b.day}${b.startTime}`)
      );
      setCalEvents(next);
      saveLocalEditableEvents(next);
      await syncEventsToAwayWindows(next, "manual");
      showToast(`iCal 주소에서 ${parsed.length}개 일정을 가져와 바로 편집할 수 있게 불러왔어요.`);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : "캘린더 주소를 불러오지 못했어요.");
    } finally {
      setSyncing(false);
    }
  };

  const downloadIcsFile = () => {
    const ics = buildIcsExportContent(calEvents);
    const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "areum-recycling-schedule.ics";
    a.click();
    URL.revokeObjectURL(url);
    showToast(".ics 파일을 내려받았어요. 열면 애플·삼성·구글 캘린더에 바로 등록돼요.");
  };

  const clearToday = async () => {
    await appendEvent("AWAY_WINDOWS_SET", { day: today, windows: [], source: "manual" });
  };

  const nextRecyclePlan = board.plans[0];
  const quickGoogleAddUrl = buildGoogleCalendarTemplateUrl({
    summary: newSummary.trim() || "우리 집 재활용 분리배출",
    day: nextRecyclePlan?.day ?? newDay,
    startTime: nextRecyclePlan ? hhmm(nextRecyclePlan.timeMin) : newStart,
    endTime: nextRecyclePlan ? hhmm(Math.min(1439, nextRecyclePlan.timeMin + 30)) : newEnd,
    details: "아름다운 세상 v3에서 추천한 분리수거 배출 시간이에요.",
  });

  return (
    <div className="card">
      <h2 className="card-h">
        <span>외출·구글 캘린더 연동</span>
        <span className={`pill ${gSession ? "ok" : "info"}`}>
          {gSession ? "Google 연동됨" : "OAuth · 직접 수정"}
        </span>
      </h2>
      <p className="sub-text">
        구글 캘린더 로그인으로 앞으로 2주 일정을 가져와 바로 수정·추가할 수 있어요. 외출과 겹치면 배출 시각을 자동으로 다시 잡아요.
      </p>
      {board.plans.map((p) => (
        <p key={p.kind} className="tiny" style={{ fontWeight: 700 }}>
          {p.kind === "recycle" ? "재활용" : "종량제"} 다음 배출: {p.day.slice(5).replace("-", "/")}({p.weekday}) {hhmm(p.timeMin)} · {p.reason}
        </p>
      ))}
      <div className="row nowrap" style={{ marginBottom: 8 }}>
        <label className="sp tiny" style={{ fontWeight: 700 }}>
          오늘 나가는 시간
          <input className="input-box" type="time" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="sp tiny" style={{ fontWeight: 700 }}>
          돌아오는 시간
          <input className="input-box" type="time" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>
      <div className="row" style={{ marginBottom: 8, gap: 6 }}>
        <button type="button" className="btn pri sp" onClick={() => void saveToday()}>오늘 외출 반영</button>
        <button
          type="button"
          className={`btn sp${panelOpen ? " pri" : ""}`}
          onClick={() => setPanelOpen((v) => !v)}
        >
          {gSession ? "구글 일정 편집" : "캘린더 연동하기"}
        </button>
      </div>

      {panelOpen && (
        <div className="gcal-panel" aria-label="구글·애플·네이버 캘린더 간편 연동 및 실시간 수정">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 6, marginBottom: 8 }}>
            <b style={{ fontSize: 13.5 }}>캘린더 간편 연동 · 실시간 수정</b>
            <div className="row" style={{ gap: 4 }}>
              {gSession ? (
                <>
                  <button type="button" className="btn sm" disabled={syncing} onClick={() => void pullGoogleEvents(gSession)}>
                    {syncing ? "동기화 중…" : "새로고침"}
                  </button>
                  <button type="button" className="btn sm" onClick={disconnectGoogle}>연결 해제</button>
                </>
              ) : (
                <a className="btn sm pri" href={quickGoogleAddUrl} target="_blank" rel="noopener noreferrer">
                  구글에 바로 등록 ↗
                </a>
              )}
            </div>
          </div>

          {/* 3 Simple Sync Methods (No Client ID needed for Quick / iCal!) */}
          <div className="chips" role="tablist" aria-label="캘린더 가져오기 방식" style={{ marginBottom: 8 }}>
            <button
              type="button"
              role="tab"
              aria-selected={importMode === "quick"}
              className={`chip${importMode === "quick" ? " on" : ""}`}
              onClick={() => setImportMode("quick")}
            >
              간편 복붙·파일
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={importMode === "ical"}
              className={`chip${importMode === "ical" ? " on" : ""}`}
              onClick={() => setImportMode("ical")}
            >
              iCal 링크 연동
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={importMode === "oauth"}
              className={`chip${importMode === "oauth" ? " on" : ""}`}
              onClick={() => setImportMode("oauth")}
            >
              구글 계정 로그인
            </button>
          </div>

          {importMode === "quick" && (
            <div className="gcal-setup-box">
              <div className="tiny" style={{ margin: "0 0 6px", fontWeight: 700 }}>
                설정 없이 바로 가져오기 · 구글/네이버/애플 캘린더·카톡 일정 복붙
              </div>
              <textarea
                className="input-box"
                rows={2}
                placeholder={"예: 내일 오후 7시 반부터 10시 저녁 약속\n12/14 14:00~16:30 팀 미팅"}
                aria-label="캘린더 일정 텍스트 붙여넣기"
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                style={{ width: "100%", resize: "vertical", marginBottom: 6 }}
              />
              <div className="row" style={{ gap: 6 }}>
                <button type="button" className="btn sm pri" onClick={() => void importFromPaste()}>
                  붙여넣은 일정 반영
                </button>
                <button type="button" className="btn sm" onClick={() => fileRef.current?.click()}>
                  .ics 파일 열기
                </button>
                <button type="button" className="btn sm" onClick={downloadIcsFile}>
                  .ics 내보내기
                </button>
              </div>
              <div className="tiny" style={{ marginTop: 6 }}>
                구글 캘린더 파일이 필요하면{" "}
                <a href="https://calendar.google.com/calendar/u/0/r/settings/export" target="_blank" rel="noopener noreferrer">
                  구글 내보내기 페이지 ↗
                </a>
                에서 `.ics`를 받아 바로 열 수 있어요.
              </div>
            </div>
          )}

          {importMode === "ical" && (
            <div className="gcal-setup-box">
              <div className="tiny" style={{ margin: "0 0 6px", fontWeight: 700 }}>
                구글 · 애플 iCloud · 네이버 캘린더 iCal(.ics) 주소 연동
              </div>
              <input
                className="input-box"
                type="url"
                placeholder="https://calendar.google.com/calendar/ical/.../basic.ics"
                aria-label="iCal 캘린더 주소"
                value={icalUrl}
                onChange={(e) => setIcalUrl(e.target.value)}
                style={{ marginBottom: 6 }}
              />
              <button
                type="button"
                className="btn sm pri"
                disabled={syncing || !icalUrl.trim()}
                onClick={() => void importFromIcalUrl()}
              >
                {syncing ? "불러오는 중…" : "캘린더 주소에서 가져오기"}
              </button>
              <div className="tiny" style={{ marginTop: 6 }}>
                구글 캘린더 → 설정 → 내 캘린더 → <b>iCal 형식의 비공개 주소</b>를 붙여 넣으면 비밀번호 없이 일정을 읽어와요.
              </div>
            </div>
          )}

          {importMode === "oauth" && !gSession && (
            <div className="gcal-setup-box">
              <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                <span className="tiny" style={{ margin: 0 }}>
                  {clientId
                    ? "구글 OAuth 앱이 연결돼 있어요. 아래 버튼으로 로그인 → 허용하면 실시간 양방향 동기화돼요."
                    : "구글 정책상 '로그인→허용' 자동 연동은 Google Cloud OAuth 클라이언트 ID 1회 등록이 필요해요."}
                </span>
                <button type="button" className="quiet-link" style={{ fontSize: 11.5 }} onClick={() => setShowClientSetup((v) => !v)}>
                  {showClientSetup ? "닫기" : "ID 입력"}
                </button>
              </div>
              {(showClientSetup || !clientId) && (
                <div style={{ marginTop: 8 }}>
                  <input
                    className="input-box"
                    type="text"
                    placeholder="1234567890-xxxx.apps.googleusercontent.com"
                    aria-label="Google OAuth 클라이언트 ID"
                    value={clientId}
                    onChange={(e) => {
                      setClientId(e.target.value);
                      saveGoogleClientId(e.target.value);
                    }}
                  />
                  <div className="tiny" style={{ marginTop: 4 }}>
                    승인된 리디렉션 URI: <code>{getRedirectUri()}</code>
                  </div>
                </div>
              )}
              <div className="row" style={{ gap: 6, marginTop: 8 }}>
                <button type="button" className="btn sm pri" onClick={launchGoogleLogin}>
                  Google 로그인 → 허용 열기
                </button>
                <a className="btn sm" href={quickGoogleAddUrl} target="_blank" rel="noopener noreferrer">
                  ID 없이 구글에 일정 추가 ↗
                </a>
              </div>
            </div>
          )}

          {syncError && (
            <div className="caution-box" role="alert" style={{ margin: "8px 0" }}>
              {syncError}
            </div>
          )}

          {/* Inline Event List with Live Edit & Delete */}
          <div className="gcal-event-list">
            <div className="tiny" style={{ fontWeight: 700, marginBottom: 4 }}>
              {gSession ? `가져온 구글 일정 (${calEvents.length}건 · 수정 시 구글에 즉시 반영)` : `로컬 연동 일정 (${calEvents.length}건 · 로그인 전에도 바로 편집 가능)`}
            </div>
            {calEvents.length === 0 ? (
              <p className="tiny">앞으로 2주 안의 일정이 없어요. 아래에서 새 일정을 바로 추가해 보세요.</p>
            ) : (
              calEvents.map((ev) => {
                const isEditing = editingId === ev.id && draftEdit;
                return (
                  <div key={ev.id} className="gcal-event-row">
                    {isEditing ? (
                      <div className="gcal-edit-form">
                        <input
                          className="input-box"
                          type="text"
                          value={draftEdit.summary}
                          aria-label="일정 제목 수정"
                          onChange={(e) => setDraftEdit({ ...draftEdit, summary: e.target.value })}
                        />
                        <div className="gcal-datetime-grid" style={{ marginTop: 6 }}>
                          <input
                            className="input-box gcal-date-span"
                            type="date"
                            value={draftEdit.day}
                            aria-label="일정 날짜 수정"
                            onChange={(e) => setDraftEdit({ ...draftEdit, day: e.target.value })}
                          />
                          <input
                            className="input-box"
                            type="time"
                            value={draftEdit.startTime}
                            aria-label="일정 시작 시각 수정"
                            onChange={(e) => setDraftEdit({ ...draftEdit, startTime: e.target.value })}
                          />
                          <input
                            className="input-box"
                            type="time"
                            value={draftEdit.endTime}
                            aria-label="일정 종료 시각 수정"
                            onChange={(e) => setDraftEdit({ ...draftEdit, endTime: e.target.value })}
                          />
                        </div>
                        <div className="row" style={{ gap: 6, marginTop: 6 }}>
                          <button type="button" className="btn sm pri" disabled={syncing} onClick={() => void saveEdit()}>
                            {gSession ? "구글에 저장" : "수정 저장"}
                          </button>
                          <button type="button" className="btn sm" onClick={() => { setEditingId(null); setDraftEdit(null); }}>
                            취소
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="row nowrap" style={{ justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 700, fontSize: 13 }}>{ev.summary}</div>
                          <div className="tiny" style={{ margin: 0 }}>
                            {ev.day} · {ev.startTime}~{ev.endTime} · {ev.origin === "google" ? "Google" : "로컬"}
                          </div>
                        </div>
                        <div className="row nowrap" style={{ gap: 4, flexShrink: 0 }}>
                          <button type="button" className="btn sm" onClick={() => startEdit(ev)}>수정</button>
                          <button type="button" className="btn sm" disabled={syncing} onClick={() => void removeCalendarEvent(ev)}>삭제</button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Add New Event Inline */}
          <div className="gcal-add-box">
            <div className="tiny" style={{ fontWeight: 700, marginBottom: 4 }}>+ 새 일정 바로 추가</div>
            <input
              className="input-box"
              type="text"
              placeholder="예: 투명페트 분리배출 / 저녁 약속"
              aria-label="새 캘린더 일정 제목"
              value={newSummary}
              onChange={(e) => setNewSummary(e.target.value)}
            />
            <div className="gcal-datetime-grid" style={{ marginTop: 6 }}>
              <input className="input-box gcal-date-span" type="date" value={newDay} aria-label="새 일정 날짜" onChange={(e) => setNewDay(e.target.value)} />
              <input className="input-box" type="time" value={newStart} aria-label="새 일정 시작" onChange={(e) => setNewStart(e.target.value)} />
              <input className="input-box" type="time" value={newEnd} aria-label="새 일정 종료" onChange={(e) => setNewEnd(e.target.value)} />
            </div>
            <button type="button" className="btn sm pri" style={{ marginTop: 6, width: "100%" }} disabled={syncing} onClick={() => void addCalendarEvent()}>
              {gSession ? "구글 캘린더에 추가하고 동기화" : "일정 추가 및 배출 시간 반영"}
            </button>
          </div>
        </div>
      )}

      <input ref={fileRef} type="file" accept=".ics,text/calendar" style={{ display: "none" }} onChange={(e) => void importIcs(e.target.files?.[0])} />
      {todayWindows.length > 0 && (
        <p className="tiny">
          오늘 외출: {todayWindows.map((w) => `${hhmm(w.startMin)}~${hhmm(w.endMin)}`).join(", ")}{" "}
          <button type="button" className="quiet-link" onClick={() => void clearToday()}>지우기</button>
        </p>
      )}
      <p className="tiny">구글 로그인 토큰은 이 브라우저 세션 메모리에만 임시 보관되며 서버로 전송되지 않아요.</p>
    </div>
  );
};

export const OutingBasketCard: React.FC = () => {
  const { daily } = useAppData();
  const kinds: ErrandKind[] = ["medicine", "battery", "lamp", "bag"];
  const openKinds = new Set(daily.errands.map((e) => e.errandKind));
  return (
    <div className="card">
      <h2 className="card-h">
        <span>🎒 외출 보관함</span>
        <span className="pill">{daily.errands.length}건</span>
      </h2>
      <p className="sub-text">집 앞에 못 버리는 것과 사 올 것을 모아 두면, 외출하는 날 오늘 판에 한 번에 떠요.</p>
      <div className="chips" style={{ marginBottom: 8 }}>
        {kinds.map((k) => (
          <button
            key={k}
            type="button"
            className="chip"
            style={{ minHeight: 44 }}
            disabled={openKinds.has(k)}
            onClick={() => void addItem("errand", ERRAND_GUIDE[k].label, { errandKind: k })}
          >
            + {ERRAND_GUIDE[k].label}
          </button>
        ))}
      </div>
      <ItemRows items={daily.errands} empty="비어 있어요. 폐의약품·폐건전지를 스캔하면 바로 담을 수 있어요." />
    </div>
  );
};

/* ───────── 동네: 이사하면 달라지는 규칙 ───────── */
export const MoveDiffNote: React.FC = () => {
  const { daily, regionalBundle, publicRule } = useAppData();
  if (!daily.lastMove) return null;
  const diff = diffRegionalRules(findRegionalRule(regionalBundle, daily.lastMove.prevRegionId), publicRule);
  if (!diff.length) return null;
  return (
    <div className="caution-box" role="note" style={{ marginTop: 8 }}>
      <b>전 동네와 달라진 점</b>
      {diff.map((d) => (
        <div key={d.label} className="tiny">
          {d.label}: {d.before} → <b>{d.after}</b>
        </div>
      ))}
    </div>
  );
};
