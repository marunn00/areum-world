import type { RegionalRuleRecord } from "./kb";
import { CATS } from "./kb";
import type { CategoryId, DerivedMeta, UserPrefs } from "./schemas";
import type { FeedbackDerivedState } from "./feedbackLoop";
import { dayKey } from "./feedbackLoop";
import { diffRegionalRules, hhmm, parseHhmm, type DailyState, type TodayBoard } from "./daily";

const ORDERED_DAYS = ["월", "화", "수", "목", "금", "토", "일"] as const;

export function parseDaysFromPublicText(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const text = raw.trim();
  if (!text) return [];
  if (/매일|연중|상시/.test(text)) return [...ORDERED_DAYS];
  const found = ORDERED_DAYS.filter((d) => text.includes(d));
  return found;
}

export function extractScheduleFromPublicRule(rule: RegionalRuleRecord): {
  regionId: string;
  recycleDays: string[];
  generalDays: string[];
  recycleTime: string;
  buildingNote: string;
} {
  const recycleDays = parseDaysFromPublicText(rule.recycleDay);
  const generalDays = parseDaysFromPublicText(rule.lifeDay);
  const validStart = parseHhmm(rule.recycleStart || "") !== null
    ? rule.recycleStart
    : parseHhmm(rule.lifeStart || "") !== null
      ? rule.lifeStart
      : "20:00";
  const place = [rule.exhaustPlace, rule.placeType].filter((v) => v && v.trim() && v !== "기타").join(" · ");
  return {
    regionId: rule.id,
    recycleDays: recycleDays.length ? recycleDays : ["월", "수", "금"],
    generalDays: generalDays.length ? generalDays : ["월", "수", "금"],
    recycleTime: validStart,
    buildingNote: place ? `${place} (공공데이터 자동 추출)` : "공공데이터 자동 추출",
  };
}

export interface AgentTraceStep {
  phase: "감지" | "판단" | "조치";
  detail: string;
}

export type AgentActionKind =
  | "auto_setup_top_region"
  | "auto_fill_schedule"
  | "simulate_evening_outing"
  | "run_demo_pile"
  | "review_exceptions"
  | "open_graduation"
  | "open_local"
  | "open_errands"
  | "open_learn";

export interface AgentAction {
  id: string;
  kind: AgentActionKind;
  title: string;
  reason: string;
  badge: string;
  primary?: boolean;
  regionId?: string;
}

export interface AgentSnapshot {
  meta: DerivedMeta;
  mode: "action_needed" | "proactive" | "monitoring";
  modeLabel: string;
  headline: string;
  trace: AgentTraceStep[];
  actions: AgentAction[];
  metrics: {
    exceptionCount: number;
    graduatedCount: number;
    readyToGraduateCount: number;
    totalCategories: number;
    shiftedPlans: number;
    todayOutings: number;
    moveDiffCount: number;
  };
}

export function runLocalAgent(params: {
  prefs: UserPrefs;
  publicRule: RegionalRuleRecord | null;
  prevRule: RegionalRuleRecord | null;
  topRegion: RegionalRuleRecord | null;
  derived: FeedbackDerivedState;
  daily: DailyState;
  board: TodayBoard;
  nowTs?: number;
}): AgentSnapshot {
  const { prefs, publicRule, prevRule, topRegion, derived, daily, board } = params;
  const nowTs = params.nowTs ?? Date.now();
  const today = dayKey(nowTs);

  const exceptionCount = derived.scans.filter(
    (s) => (s.hold && s.status === "unconfirmed") || s.conflictWithRule
  ).length;
  const masteryList = Object.values(derived.mastery);
  const graduatedCount = masteryList.filter((m) => m.stage === "graduated").length;
  const readyToGraduate = masteryList.filter((m) => m.stage === "mastered");
  const shiftedPlans = board.plans.filter((p) => p.shifted);
  const todayOutings = daily.awayWindows.filter((w) => w.day === today);
  const moveDiff = daily.lastMove ? diffRegionalRules(prevRule, publicRule) : [];
  const hasAlignedSchedule = !!prefs.homeSchedule && prefs.homeSchedule.regionId === prefs.regionId;

  const observeParts: string[] = [];
  observeParts.push(publicRule ? `${publicRule.sido} ${publicRule.sigungu}` : "동네 미설정");
  observeParts.push(hasAlignedSchedule ? `배출 ${prefs.homeSchedule!.recycleTime}` : "우리 집 일정 미설정");
  if (todayOutings.length) {
    observeParts.push(`오늘 외출 ${todayOutings.map((w) => `${hhmm(w.startMin)}~${hhmm(w.endMin)}`).join(", ")}`);
  }
  if (exceptionCount > 0) observeParts.push(`예외·보류 ${exceptionCount}건`);
  if (daily.errands.length > 0) observeParts.push(`외출 보관함 ${daily.errands.length}건`);
  if (daily.shopping.length > 0) observeParts.push(`장보기 ${daily.shopping.length}건`);
  if (moveDiff.length > 0) observeParts.push(`이사 변경 규칙 ${moveDiff.length}건`);

  const actions: AgentAction[] = [];
  let reason = "";
  let planSummary = "";
  let headline = board.briefing;

  if (!prefs.regionId) {
    const pick = topRegion;
    const pickName = pick ? `${pick.sido} ${pick.sigungu}` : "서울특별시 관악구";
    reason = "동네와 배출 일정이 없어 전국 공통 기준만 대기 중이에요. 1인가구 상위 동네를 연결하면 자동 재조정이 켜져요.";
    planSummary = `${pickName} 공공 규칙을 읽어 배출 요일·시각까지 한 번에 자동 세팅할 수 있어요.`;
    headline = "분리배출 도우미가 준비됐어요. 동네 규칙 자동 세팅이나 말로 맡기기를 바로 써 보세요.";
    if (pick) {
      actions.push({
        id: "act_setup_top",
        kind: "auto_setup_top_region",
        title: `${pick.sigungu} 자동 세팅`,
        reason: `1인가구 ${pick.singleHouseholds ? `${(pick.singleHouseholds / 10000).toFixed(1)}만` : "상위"} · 공공 규칙에서 배출 일정 자동 추출`,
        badge: "원탭 자동",
        primary: true,
        regionId: pick.id,
      });
    }
    actions.push({
      id: "act_pick_local",
      kind: "open_local",
      title: "1인가구 TOP 10 동네 고르기",
      reason: "전국 198개 시군구 중 1인가구 많은 순 앞의 10곳 바로 보기",
      badge: "3단계 규칙",
    });
  } else if (!hasAlignedSchedule && publicRule) {
    const extracted = extractScheduleFromPublicRule(publicRule);
    reason = `${publicRule.sigungu} 공공 규칙은 연결됐지만 우리 집 배출 일정이 비어 있어 외출 충돌 계산을 못 하고 있어요.`;
    planSummary = `공공데이터(${extracted.recycleDays.join("·")} ${extracted.recycleTime})로 우리 집 일정을 즉시 채울 수 있어요.`;
    headline = `${publicRule.sigungu} 공공 규칙에서 배출 요일(${extracted.recycleDays.join("·")} ${extracted.recycleTime})을 자동 추출했어요.`;
    actions.push({
      id: "act_fill_schedule",
      kind: "auto_fill_schedule",
      title: "공공 규칙으로 일정 자동 채우기",
      reason: `재활용 ${extracted.recycleDays.join("·")} ${extracted.recycleTime} 즉시 적용`,
      badge: "원탭 자동",
      primary: true,
    });
  } else if (shiftedPlans.length > 0) {
    const sp = shiftedPlans[0];
    reason = `오늘 외출 일정과 ${sp.kind === "recycle" ? "재활용" : "종량제"} 배출 시간이 겹치는 충돌을 감지했어요.`;
    planSummary = `${sp.weekday}요일 ${hhmm(sp.timeMin)}로 배출 계획을 자동 재조정해 오늘 판에 올려 뒀어요.`;
    headline = `외출 충돌 감지 → ${sp.kind === "recycle" ? "재활용" : "종량제"} 배출을 ${sp.weekday}요일 ${hhmm(sp.timeMin)}로 자동 조정했어요.`;
  } else if (exceptionCount > 0) {
    reason = `확신 부족 보류 또는 공식 지침과 충돌한 스캔 ${exceptionCount}건이 남아 있어요.`;
    planSummary = "예외 건만 골라 1탭으로 확인하면 오답 습관을 바로 잡을 수 있어요.";
    headline = `확인이 필요한 예외 스캔 ${exceptionCount}건을 감지했어요. 지금 바로 정리할까요?`;
  } else if (moveDiff.length > 0) {
    reason = `이사 후 전 동네와 달라진 배출 규칙 ${moveDiff.length}건(${moveDiff.map((d) => d.label).join(", ")})을 감지했어요.`;
    planSummary = "바뀐 요일과 배출 장소만 추려 동네 탭 상단에 고정해 뒀어요.";
    headline = `이사 후 바뀐 규칙 ${moveDiff.length}건을 찾았어요. 새 동네 일정에 맞춰 조정할 수 있어요.`;
  } else {
    const nextPlan = board.plans[0];
    reason = nextPlan
      ? `다음 ${nextPlan.kind === "recycle" ? "재활용" : "종량제"} 배출(${nextPlan.weekday}요일 ${hhmm(nextPlan.timeMin)})까지 충돌이 없어요.`
      : "현재 일정 충돌·규칙 예외 없이 안정적으로 유지되고 있어요.";
    planSummary = todayOutings.length
      ? `오늘 외출 창(${todayOutings.map((w) => `${hhmm(w.startMin)}~${hhmm(w.endMin)}`).join(", ")})에 맞춰 보관함과 배출을 추적 중이에요.`
      : "저녁 외출이나 캘린더(.ics)를 넣으면 배출 시간을 바로 재계산해요.";
  }

  if (exceptionCount > 0) {
    actions.push({
      id: "act_exceptions",
      kind: "review_exceptions",
      title: `예외·보류 ${exceptionCount}건 바로 점검`,
      reason: "공식 지침과 다르거나 확신 부족 건만 모아 확인",
      badge: "예외 우선",
      primary: actions.length === 0,
    });
  }

  if (hasAlignedSchedule && todayOutings.length === 0) {
    actions.push({
      id: "act_sim_outing",
      kind: "simulate_evening_outing",
      title: "오늘 저녁 외출(19:00~22:30) 자동 재조정",
      reason: "야근·약속 시 배출 시간이 귀가 직후로 어떻게 바뀌는지 바로 적용",
      badge: "자율 재조정",
      primary: actions.length === 0,
    });
  }

  if (readyToGraduate.length > 0) {
    const firstCat = readyToGraduate[0].category as CategoryId;
    actions.push({
      id: "act_graduate",
      kind: "open_graduation",
      title: `${CATS[firstCat].short} 친구 졸업식 열기`,
      reason: `졸업 준비 완료 ${readyToGraduate.length}개 품목 · 이제 1줄 요약으로 전환`,
      badge: "졸업 달성",
    });
  }

  if (daily.errands.length > 0 && todayOutings.length === 0) {
    actions.push({
      id: "act_errands",
      kind: "open_errands",
      title: `외출 보관함 ${daily.errands.length}건 챙기기`,
      reason: "외출 시간을 넣으면 출발 전 1장 카드로 묶어 드려요",
      badge: "외출 연동",
    });
  }

  if (actions.length < 3) {
    actions.push({
      id: "act_demo_pile",
      kind: "run_demo_pile",
      title: "AI 묶음 사진 자동 분석 체험",
      reason: "겹친 쓰레기 영역 분할 + 송장 개인정보 자동 모자이크",
      badge: "AI 비전",
    });
  }

  const mode: AgentSnapshot["mode"] =
    exceptionCount > 0 || shiftedPlans.length > 0
      ? "action_needed"
      : !prefs.regionId || !hasAlignedSchedule || readyToGraduate.length > 0
        ? "proactive"
        : "monitoring";

  const modeLabel =
    mode === "action_needed"
      ? shiftedPlans.length > 0
        ? "충돌 자동 재조정됨"
        : `예외 ${exceptionCount}건 감지`
      : mode === "proactive"
        ? `자동 제안 ${actions.length}건`
        : "실시간 로컬 감지 중";

  return {
    meta: {
      source_layer: "L1",
      source_ids: daily.meta.source_ids,
      calc_name: "runLocalAgent",
      calc_version: "1.0.0",
      computed_at: nowTs,
    },
    mode,
    modeLabel,
    headline,
    trace: [
      { phase: "감지", detail: observeParts.join(" · ") },
      { phase: "판단", detail: reason },
      { phase: "조치", detail: planSummary },
    ],
    actions: actions.slice(0, 3),
    metrics: {
      exceptionCount,
      graduatedCount,
      readyToGraduateCount: readyToGraduate.length,
      totalCategories: masteryList.length,
      shiftedPlans: shiftedPlans.length,
      todayOutings: todayOutings.length,
      moveDiffCount: moveDiff.length,
    },
  };
}
