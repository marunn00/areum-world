import type { CategoryId, DerivedMeta, DomainEvent, UserPrefs } from "./schemas";
import { CATS, KB, matchKB } from "./kb";

export const HARD_LIMITS = {
  N_DAY_NOTIF: 3, // 하루 총 알림 상한 (수거일 + 신상 레이더 공용)
  Q_MAX_PER_DAY: 2, // 하루 "AI에게 알려 주기" 질문 상한
  EWMA_ALPHA: 0.35, // 숙달도 이동평균 계수 (P0 실측 전 초기값)
  THETA_PRACTICE: 0.55, // 연습(먼저 맞혀보기) 전환 기준
  THETA_MASTERED: 0.8, // 숙달(졸업 대기) 기준
  DISTINCT_DAYS_GRADUATE: 3, // 졸업에 필요한 서로 다른 정답일 수
};

export function dayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function weekKey(ts: number): string {
  const d = new Date(ts);
  const day = d.getDay() || 7;
  d.setDate(d.getDate() - day + 1);
  return dayKey(d.getTime());
}

export type LifecycleStage = "active" | "practicing" | "mastered" | "graduated";

export interface CategoryMastery {
  category: CategoryId;
  score: number; // m_c in [0, 1]
  attempts: number;
  independentCorrect: number;
  independentTotal: number;
  distinctCorrectDays: number;
  lastAttemptTs: number | null;
  stage: LifecycleStage;
  stageNum: 1 | 2 | 3 | 4;
}

export interface MaterializedScan {
  id: string;
  ts: number;
  item: string;
  inputText: string;
  predictedCategory: CategoryId | null;
  finalCategory: CategoryId | null;
  material: string;
  confidence: number;
  hold: boolean;
  status: "unconfirmed" | "confirmed" | "corrected";
  conflictWithRule: boolean;
  contamination: boolean;
  source: string;
  via: string;
  blobId: string | null;
  piiBlurred: boolean;
  topCandidates: Array<{ category: CategoryId; score: number }>;
  ocrMarks: string[];
  barcode: string | null;
  productId: string | null;
  steps: string[];
  caution: string;
  ruleLayer: "national" | "sigungu" | "home";
}

export interface FeedbackDerivedState {
  meta: DerivedMeta;
  scans: MaterializedScan[];
  ratings: Record<string, 1 | -1>;
  mastery: Record<CategoryId, CategoryMastery>;
  um2IndependentAcc: number | null;
  um5HelpDependency: number | null;
  weeklyActiveDays: number;
  todayKey: string;
  todayScans: number;
  todayQuestions: number;
  todayNotifs: number;
  todayRates: number;
  todayIndependentAttempts: number;
  gameBest: number;
  gamePlays: number;
  gameLastDay: string | null;
  conflicts: Array<{
    id: string;
    scanId: string;
    item: string;
    userCat: CategoryId;
    officialCat: CategoryId;
    reason: string;
    ts: number;
  }>;
  mistakeExhibition: Array<{ item: string; fromCat: CategoryId | null; toCat: CategoryId; ts: number }>;
  cardTiers: Record<string, { item: string; cat: CategoryId; days: number; tier: "none" | "bronze" | "silver" | "gold" }>;
  reviewQueue: Array<{ item: string; cat: CategoryId; riskScore: number; reason: string }>;
}

/**
 * L0 불변 이벤트 배열에서 L1~L4 파생 상태 전체를 결정론적으로 재계산한다.
 */
export function deriveFeedbackState(events: DomainEvent[], prefs: UserPrefs, nowTs = Date.now()): FeedbackDerivedState {
  const sorted = [...events].sort((a, b) => a.ts - b.ts);
  const scanMap = new Map<string, MaterializedScan>();
  const ratings: Record<string, 1 | -1> = {};
  const conflicts: FeedbackDerivedState["conflicts"] = [];
  const mistakeMap = new Map<string, { item: string; fromCat: CategoryId | null; toCat: CategoryId; ts: number }>();
  const itemCorrectDays = new Map<string, { item: string; cat: CategoryId; days: Set<string>; lastTs: number; wrongCount: number }>();

  const catAcc: Record<
    CategoryId,
    { m: number; attempts: number; indOk: number; indTot: number; days: Set<string>; lastTs: number | null }
  > = {} as never;
  (Object.keys(CATS) as CategoryId[]).forEach((c) => {
    catAcc[c] = { m: 0.25, attempts: 0, indOk: 0, indTot: 0, days: new Set(), lastTs: null };
  });

  const today = dayKey(nowTs);
  const thisWeek = weekKey(nowTs);
  const activeWeekDays = new Set<string>();
  let todayScans = 0;
  let todayQuestions = 0;
  let todayNotifs = 0;
  let todayRates = 0;
  let todayIndependentAttempts = 0;
  let gameBest = 0;
  let gamePlays = 0;
  let gameLastDay: string | null = null;
  let totalIndOk = 0;
  let totalIndTot = 0;
  let helpedScans = 0;

  for (const ev of sorted) {
    const dk = dayKey(ev.ts);
    if (weekKey(ev.ts) === thisWeek && ["SCAN_RECORDED", "QUIZ_ATTEMPTED", "ASK_ANSWERED", "LABEL_CONFIRMED", "LABEL_CORRECTED", "MINIGAME_FINISHED"].includes(ev.type)) {
      activeWeekDays.add(dk);
    }

    if (ev.type === "SCAN_RECORDED") {
      const p = ev.payload;
      if (dk === today) todayScans++;
      if (!p.hold) helpedScans++;
      scanMap.set(ev.id, {
        id: ev.id,
        ts: ev.ts,
        item: p.item,
        inputText: p.inputText,
        predictedCategory: p.category,
        finalCategory: p.category,
        material: p.material,
        confidence: p.confidence,
        hold: p.hold,
        status: "unconfirmed",
        conflictWithRule: false,
        contamination: p.contamination,
        source: p.source,
        via: p.via,
        blobId: p.blobId,
        piiBlurred: p.piiBlurred,
        topCandidates: p.topCandidates,
        ocrMarks: p.ocrMarks,
        barcode: p.barcode,
        productId: null,
        steps: p.steps,
        caution: p.caution,
        ruleLayer: p.ruleLayer,
      });
    } else if (ev.type === "LABEL_CONFIRMED") {
      const s = scanMap.get(ev.payload.scanId);
      if (s) {
        s.status = "confirmed";
        s.finalCategory = ev.payload.category;
        const acc = catAcc[ev.payload.category];
        acc.attempts++;
        // 안내 확인("맞아요")만으로는 졸업 임계치(0.80)를 넘기지 못하도록 상한 0.72 적용
        acc.m = Math.min(0.72, (1 - HARD_LIMITS.EWMA_ALPHA) * acc.m + HARD_LIMITS.EWMA_ALPHA * 0.85);
        acc.days.add(dk);
        acc.lastTs = ev.ts;
        const ic = itemCorrectDays.get(s.item) || { item: s.item, cat: ev.payload.category, days: new Set(), lastTs: ev.ts, wrongCount: 0 };
        ic.days.add(dk);
        ic.lastTs = ev.ts;
        itemCorrectDays.set(s.item, ic);
      }
    } else if (ev.type === "LABEL_CORRECTED") {
      const s = scanMap.get(ev.payload.scanId);
      if (s) {
        s.status = "corrected";
        s.finalCategory = ev.payload.toCat;
        s.conflictWithRule = ev.payload.conflictWithRule;
        if (!ev.payload.conflictWithRule) {
          mistakeMap.set(s.item, { item: s.item, fromCat: ev.payload.fromCat, toCat: ev.payload.toCat, ts: ev.ts });
          const acc = catAcc[ev.payload.toCat];
          acc.attempts++;
          acc.days.add(dk);
          acc.lastTs = ev.ts;
          const ic = itemCorrectDays.get(s.item) || { item: s.item, cat: ev.payload.toCat, days: new Set(), lastTs: ev.ts, wrongCount: 0 };
          ic.days.add(dk);
          ic.wrongCount++;
          ic.lastTs = ev.ts;
          itemCorrectDays.set(s.item, ic);
        }
      }
    } else if (ev.type === "RULE_CONFLICT_DETECTED") {
      conflicts.push({ id: ev.id, ts: ev.ts, ...ev.payload });
    } else if (ev.type === "ASK_ANSWERED") {
      const p = ev.payload;
      // 질문 예산(Q_MAX_PER_DAY)은 보류 질문(withoutHint=false)만 차감; 먼저 맞혀보기(withoutHint=true)는 독립 시도
      if (dk === today && !p.withoutHint) todayQuestions++;
      const targetCat = p.ruleCat || p.chosenCat;
      const acc = catAcc[targetCat];
      acc.attempts++;
      acc.lastTs = ev.ts;
      if (p.withoutHint) {
        if (dk === today) todayIndependentAttempts++;
        acc.indTot++;
        totalIndTot++;
        if (p.correct) {
          acc.indOk++;
          totalIndOk++;
          acc.days.add(dk);
        }
      }
      acc.m = (1 - HARD_LIMITS.EWMA_ALPHA) * acc.m + HARD_LIMITS.EWMA_ALPHA * (p.correct ? 1 : 0);
      const ic = itemCorrectDays.get(p.item) || { item: p.item, cat: targetCat, days: new Set(), lastTs: ev.ts, wrongCount: 0 };
      if (p.correct) ic.days.add(dk);
      else ic.wrongCount++;
      ic.lastTs = ev.ts;
      itemCorrectDays.set(p.item, ic);
    } else if (ev.type === "QUIZ_ATTEMPTED") {
      const p = ev.payload;
      const acc = catAcc[p.category];
      acc.attempts++;
      acc.lastTs = ev.ts;
      if (p.withoutHint) {
        if (dk === today) todayIndependentAttempts++;
        acc.indTot++;
        totalIndTot++;
        if (p.correct) {
          acc.indOk++;
          totalIndOk++;
          acc.days.add(dk);
        }
      }
      acc.m = (1 - HARD_LIMITS.EWMA_ALPHA) * acc.m + HARD_LIMITS.EWMA_ALPHA * (p.correct ? 1 : 0);
      const ic = itemCorrectDays.get(p.item) || { item: p.item, cat: p.category, days: new Set(), lastTs: ev.ts, wrongCount: 0 };
      if (p.correct) ic.days.add(dk);
      else ic.wrongCount++;
      ic.lastTs = ev.ts;
      itemCorrectDays.set(p.item, ic);
    } else if (ev.type === "PRODUCT_LINKED") {
      const s = scanMap.get(ev.payload.scanId);
      if (s) s.productId = ev.payload.productId;
    } else if (ev.type === "PRODUCT_RATED") {
      ratings[ev.payload.productId] = ev.payload.rating;
      if (dk === today) todayRates++;
    } else if (ev.type === "NOTIF_DISPATCHED") {
      if (dk === today) todayNotifs++;
    } else if (ev.type === "MINIGAME_FINISHED") {
      gamePlays++;
      gameBest = Math.max(gameBest, ev.payload.score);
      gameLastDay = dk;
      // 미니게임 오답은 복습 큐 우선순위(wrongCount)에만 반영해 UM2 하향 편향 방지
      for (const m of ev.payload.missedItems) {
        const ic = itemCorrectDays.get(m.item) || { item: m.item, cat: m.category, days: new Set(), lastTs: ev.ts, wrongCount: 0 };
        ic.wrongCount++;
        ic.lastTs = ev.ts;
        itemCorrectDays.set(m.item, ic);
      }
    }
  }

  const mastery: Record<CategoryId, CategoryMastery> = {} as never;
  (Object.keys(CATS) as CategoryId[]).forEach((c) => {
    const a = catAcc[c];
    const gradTs = prefs.graduatedConfirmed[c];
    let stage: LifecycleStage = "active";
    let stageNum: 1 | 2 | 3 | 4 = 1;
    if (gradTs && a.m >= HARD_LIMITS.THETA_PRACTICE && a.indOk >= 1) {
      stage = "graduated";
      stageNum = 4;
    } else if (a.m >= HARD_LIMITS.THETA_MASTERED && a.days.size >= HARD_LIMITS.DISTINCT_DAYS_GRADUATE && a.indOk >= 1) {
      stage = "mastered";
      stageNum = 3;
    } else if (a.m >= HARD_LIMITS.THETA_PRACTICE && a.attempts >= 2) {
      stage = "practicing";
      stageNum = 2;
    }
    mastery[c] = {
      category: c,
      score: Number(a.m.toFixed(3)),
      attempts: a.attempts,
      independentCorrect: a.indOk,
      independentTotal: a.indTot,
      distinctCorrectDays: a.days.size,
      lastAttemptTs: a.lastTs,
      stage,
      stageNum,
    };
  });

  // 카드 승급 등급 (A4: 서로 다른 날 정답 기준)
  const cardTiers: FeedbackDerivedState["cardTiers"] = {};
  itemCorrectDays.forEach((v, k) => {
    const d = v.days.size;
    const tier = d >= 7 ? "gold" : d >= 5 ? "silver" : d >= 3 ? "bronze" : "none";
    cardTiers[k] = { item: v.item, cat: v.cat, days: d, tier };
  });

  // K-1(망각 위험) + K-2(숙달 격차) 기반 복습 큐 정렬
  const reviewQueue: FeedbackDerivedState["reviewQueue"] = KB.map((entry) => {
    const ic = itemCorrectDays.get(entry.item);
    const mc = mastery[entry.cat].score;
    const daysSince = ic ? Math.min(30, (nowTs - ic.lastTs) / 864e5) : 7;
    const wrongBoost = ic ? Math.min(1, ic.wrongCount * 0.28) : entry.tricky ? 0.35 : 0.1;
    const forgettingRisk = 1 - Math.exp(-daysSince / 6);
    const masteryGap = 1 - mc;
    const riskScore = Number((0.45 * forgettingRisk + 0.35 * masteryGap + 0.2 * wrongBoost).toFixed(3));
    const reason =
      ic && ic.wrongCount > 0
        ? `최근 헷갈린 기록 ${ic.wrongCount}회`
        : entry.tricky
          ? "자주 헷갈리는 경계 품목"
          : daysSince >= 3
            ? `${Math.floor(daysSince)}일 전 확인 · 복습 시점`
            : "숙달 연습 추천";
    return { item: entry.item, cat: entry.cat, riskScore, reason };
  }).sort((a, b) => b.riskScore - a.riskScore);

  const scans = [...scanMap.values()].sort((a, b) => b.ts - a.ts);
  const totalActions = scans.length + totalIndTot;

  return {
    meta: {
      source_layer: "L0",
      source_ids: sorted.slice(-50).map((e) => e.id),
      calc_name: "deriveFeedbackState",
      calc_version: "3.0.0",
      computed_at: nowTs,
    },
    scans,
    ratings,
    mastery,
    um2IndependentAcc: totalIndTot > 0 ? totalIndOk / totalIndTot : null,
    um5HelpDependency: totalActions > 0 ? helpedScans / totalActions : null,
    weeklyActiveDays: activeWeekDays.size,
    todayKey: today,
    todayScans,
    todayQuestions,
    todayNotifs,
    todayRates,
    todayIndependentAttempts,
    gameBest,
    gamePlays,
    gameLastDay,
    conflicts: conflicts.sort((a, b) => b.ts - a.ts),
    mistakeExhibition: [...mistakeMap.values()].sort((a, b) => b.ts - a.ts),
    cardTiers,
    reviewQueue,
  };
}

/**
 * 하드 제약 #6 (아첨 금지): 사용자 정정이 공식 규칙과 충돌하는지 대조한다.
 */
export function checkRuleConflict(
  itemText: string,
  userChosenCat: CategoryId,
  contamination: boolean
): { conflict: boolean; officialCat: CategoryId | null; reason: string } {
  const m = matchKB(itemText);
  if (!m.entry) return { conflict: false, officialCat: null, reason: "" };
  let officialCat = m.entry.cat;
  if (contamination && ["vinyl", "plastic", "paper", "styro"].includes(officialCat)) {
    officialCat = "general";
  }
  if (officialCat !== userChosenCat) {
    return {
      conflict: true,
      officialCat,
      reason: `공식 지침에서는 '${m.entry.item}'을(를) '${CATS[officialCat].name}'으로 안내합니다. (${m.entry.why})`,
    };
  }
  return { conflict: false, officialCat, reason: "" };
}

/**
 * 하드 제약 #1·#2: 알림 및 질문 예산 가드레일
 */
export function canDispatchNotification(state: FeedbackDerivedState, prefs: UserPrefs, now = new Date()): { allowed: boolean; reason?: string } {
  if (!prefs.notify) return { allowed: false, reason: "알림이 꺼져 있습니다." };
  if (state.todayNotifs >= HARD_LIMITS.N_DAY_NOTIF) {
    return { allowed: false, reason: `하루 알림 예산(${HARD_LIMITS.N_DAY_NOTIF}회)에 도달했습니다.` };
  }
  const h = now.getHours();
  const quiet =
    prefs.quietStartHour > prefs.quietEndHour
      ? h >= prefs.quietStartHour || h < prefs.quietEndHour
      : h >= prefs.quietStartHour && h < prefs.quietEndHour;
  if (quiet) return { allowed: false, reason: `방해금지 시간대(${prefs.quietStartHour}시~${prefs.quietEndHour}시)입니다.` };
  return { allowed: true };
}

export function shouldAskQuestion(state: FeedbackDerivedState, cat: CategoryId | null): boolean {
  if (state.todayQuestions >= HARD_LIMITS.Q_MAX_PER_DAY) return false;
  if (cat && state.mastery[cat].stage === "graduated") return false;
  return true;
}

/**
 * 하드 제약 #7 & 일반앱_구현계획 D5: 안전한 영양 정보 포매터
 * "건강하다 / 좋다 / 나쁘다" 단정 문구를 쓰지 않고 공식 수치 + 한국인 1일 영양성분 기준치 대비 %만 계산한다.
 */
const KR_DAILY_REF = {
  kcal: 2000,
  carb_g: 324,
  sugar_g: 100,
  protein_g: 55,
  fat_g: 54,
  sat_fat_g: 15,
  sodium_mg: 2000,
  fiber_g: 25,
};

export interface SafeNutritionRow {
  key: string;
  label: string;
  value: number | null;
  unit: string;
  dvPct: number | null;
}

export function formatSafeNutrition(nutrition: Record<string, number | null | undefined> | undefined): SafeNutritionRow[] {
  const n = nutrition || {};
  const specs: Array<[keyof typeof KR_DAILY_REF, string, string]> = [
    ["kcal", "열량", "kcal"],
    ["sugar_g", "당류", "g"],
    ["sodium_mg", "나트륨", "mg"],
    ["sat_fat_g", "포화지방", "g"],
    ["protein_g", "단백질", "g"],
    ["fiber_g", "식이섬유", "g"],
    ["carb_g", "탄수화물", "g"],
    ["fat_g", "지방", "g"],
  ];
  return specs.map(([key, label, unit]) => {
    const raw = n[key];
    const val = typeof raw === "number" && !Number.isNaN(raw) ? raw : null;
    const dvPct = val != null ? Math.round((val / KR_DAILY_REF[key]) * 100) : null;
    return { key, label, value: val, unit, dvPct };
  });
}
