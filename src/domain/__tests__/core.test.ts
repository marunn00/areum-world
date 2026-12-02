import { describe, expect, it } from "vitest";
import {
  HARD_LIMITS,
  canDispatchNotification,
  checkRuleConflict,
  deriveFeedbackState,
  formatSafeNutrition,
  shouldAskQuestion,
  type MaterializedScan,
} from "../feedbackLoop";
import { KB, matchKB, mergeRegionalRule, type RegionalRuleRecord } from "../kb";
import { ACHIEVEMENTS, DECOR, evaluateAchievements, isDecorUnlocked } from "../achievements";
import { computeCategoryShares, computeECE, computeLast14Days, wilson95 } from "../stats";
import { RecommenderEngine, type CatalogProduct, type RecModel } from "../recommender";
import { decryptBackup, encryptBackup } from "../cryptoBackup";
import { DEFAULT_PREFS, type CategoryId, type DomainEvent, type UserPrefs } from "../schemas";

const day = (n: number, hour = 12) => new Date(2025, 0, 1 + n, hour, 0, 0).getTime();
const NOW = day(14);
const base = (id: string, ts: number) => ({ id, ts, tz_offset_min: 0, schema_ver: 1 as const });
const prefs = (over: Partial<UserPrefs> = {}): UserPrefs => ({ ...DEFAULT_PREFS, ...over });
const near = (actual: number, expected: number, tol = 0.0006) => expect(Math.abs(actual - expected)).toBeLessThan(tol);

function scanEv(id: string, ts: number, item: string, over: Record<string, unknown> = {}): DomainEvent {
  return {
    ...base(id, ts),
    type: "SCAN_RECORDED",
    payload: {
      item,
      inputText: item,
      category: "pet",
      baseCategory: "pet",
      material: "PET",
      confidence: 0.9,
      hold: false,
      contamination: false,
      contaminationApplied: false,
      source: "text",
      via: "keyword",
      blobId: null,
      piiBlurred: false,
      topCandidates: [],
      ocrMarks: [],
      barcode: null,
      matchedKey: "",
      steps: [],
      caution: "",
      ruleLayer: "national",
      ...over,
    },
  } as DomainEvent;
}
const confirmEv = (id: string, ts: number, scanId: string, category: CategoryId): DomainEvent => ({
  ...base(id, ts),
  type: "LABEL_CONFIRMED",
  payload: { scanId, category },
});
const correctEv = (id: string, ts: number, scanId: string, fromCat: CategoryId | null, toCat: CategoryId, conflictWithRule: boolean): DomainEvent => ({
  ...base(id, ts),
  type: "LABEL_CORRECTED",
  payload: { scanId, fromCat, toCat, conflictWithRule },
});
const quizEv = (id: string, ts: number, item: string, category: CategoryId, correct: boolean, withoutHint = true): DomainEvent => ({
  ...base(id, ts),
  type: "QUIZ_ATTEMPTED",
  payload: { item, category, chosenCat: correct ? category : "general", correct, withoutHint, source: "review_quiz" },
});
const askEv = (id: string, ts: number, withoutHint = false): DomainEvent => ({
  ...base(id, ts),
  type: "ASK_ANSWERED",
  payload: { scanId: "s", item: "x", chosenCat: "pet", ruleCat: "pet", withoutHint, correct: true, userConfidence: "sure" },
});
const notifEv = (id: string, ts: number): DomainEvent => ({
  ...base(id, ts),
  type: "NOTIF_DISPATCHED",
  payload: { kind: "schedule", title: "t" },
});

describe("deriveFeedbackState", () => {
  it("returns neutral state for no events", () => {
    const s = deriveFeedbackState([], prefs(), NOW);
    expect(s.um2IndependentAcc).toBeNull();
    expect(s.um5HelpDependency).toBeNull();
    expect(s.scans).toEqual([]);
    expect(s.mastery.pet).toMatchObject({ score: 0.25, attempts: 0, stage: "active", stageNum: 1 });
  });

  it("is order-independent (replays by timestamp)", () => {
    const evs = [quizEv("q1", day(0), "페트병", "pet", true), quizEv("q2", day(1), "페트병", "pet", false), quizEv("q3", day(2), "페트병", "pet", true)];
    const a = deriveFeedbackState(evs, prefs(), NOW);
    const b = deriveFeedbackState([...evs].reverse(), prefs(), NOW);
    expect(b.mastery.pet).toEqual(a.mastery.pet);
  });

  it("updates mastery EWMA with alpha 0.35 from 0.25", () => {
    expect(HARD_LIMITS.EWMA_ALPHA).toBe(0.35);
    const right = deriveFeedbackState([quizEv("q1", day(0), "페트병", "pet", true)], prefs(), NOW);
    near(right.mastery.pet.score, 0.5125);
    const wrong = deriveFeedbackState([quizEv("q1", day(0), "페트병", "pet", false)], prefs(), NOW);
    near(wrong.mastery.pet.score, 0.1625);
    const seq = deriveFeedbackState(
      [quizEv("q1", day(0), "페트병", "pet", true), quizEv("q2", day(0), "페트병", "pet", true), quizEv("q3", day(0), "페트병", "pet", false)],
      prefs(),
      NOW
    );
    near(seq.mastery.pet.score, 0.65 * 0.683125);
    expect(seq.mastery.can.score).toBe(0.25);
  });

  it("LABEL_CONFIRMED pulls mastery toward 0.85 without counting as independent", () => {
    const s = deriveFeedbackState([scanEv("s1", day(0), "페트병"), confirmEv("c1", day(0), "s1", "pet")], prefs(), NOW);
    near(s.mastery.pet.score, 0.46);
    expect(s.mastery.pet).toMatchObject({ attempts: 1, independentTotal: 0, distinctCorrectDays: 1 });
    expect(s.scans[0]).toMatchObject({ status: "confirmed", finalCategory: "pet" });
  });

  it("computes UM2 from hint-free attempts only", () => {
    const s = deriveFeedbackState(
      [
        quizEv("q1", day(0), "페트병", "pet", true, true),
        quizEv("q2", day(0), "캔", "can", false, true),
        quizEv("q3", day(0), "종이", "paper", true, false),
      ],
      prefs(),
      NOW
    );
    expect(s.um2IndependentAcc).toBe(0.5);
    expect(s.mastery.pet).toMatchObject({ independentCorrect: 1, independentTotal: 1 });
    expect(s.mastery.paper.independentTotal).toBe(0);
  });

  it("computes UM5 help dependency = helped scans / (scans + independent attempts)", () => {
    const s = deriveFeedbackState(
      [
        scanEv("s1", day(0), "a"),
        scanEv("s2", day(0), "b"),
        scanEv("s3", day(0), "c", { hold: true }),
        quizEv("q1", day(0), "페트병", "pet", true),
      ],
      prefs(),
      NOW
    );
    expect(s.um5HelpDependency).toBe(2 / 4);
  });

  it("promotes cards bronze/silver/gold by distinct correct days (3/5/7)", () => {
    const evs: DomainEvent[] = [];
    let n = 0;
    const correctOn = (item: string, days: number[]) => days.forEach((d) => evs.push(quizEv(`q${n++}`, day(d), item, "pet", true)));
    correctOn("two", [0, 1]);
    correctOn("three", [0, 1, 2]);
    correctOn("four", [0, 1, 2, 3]);
    correctOn("five", [0, 1, 2, 3, 4]);
    correctOn("seven", [0, 1, 2, 3, 4, 5, 6]);
    correctOn("sameDay", [0, 0, 0, 0]);
    const t = deriveFeedbackState(evs, prefs(), NOW).cardTiers;
    expect(t.two).toMatchObject({ days: 2, tier: "none" });
    expect(t.three).toMatchObject({ days: 3, tier: "bronze" });
    expect(t.four.tier).toBe("bronze");
    expect(t.five).toMatchObject({ days: 5, tier: "silver" });
    expect(t.seven).toMatchObject({ days: 7, tier: "gold" });
    expect(t.sameDay).toMatchObject({ days: 1, tier: "none" });
  });

  it("wrong answers do not add card days", () => {
    const evs = [0, 1, 2].map((d) => quizEv(`q${d}`, day(d), "x", "pet", false));
    expect(deriveFeedbackState(evs, prefs(), NOW).cardTiers.x).toMatchObject({ days: 0, tier: "none" });
  });

  it("exhibits mistakes only when the correction does not conflict with the official rule", () => {
    const s = deriveFeedbackState(
      [
        scanEv("s1", day(0), "치킨뼈", { category: "food" }),
        correctEv("c1", day(0), "s1", "food", "general", false),
        scanEv("s2", day(1), "페트병"),
        correctEv("c2", day(1), "s2", "pet", "general", true),
      ],
      prefs(),
      NOW
    );
    expect(s.mistakeExhibition).toEqual([{ item: "치킨뼈", fromCat: "food", toCat: "general", ts: day(0) }]);
    const byId = Object.fromEntries(s.scans.map((x) => [x.id, x]));
    expect(byId.s1).toMatchObject({ status: "corrected", finalCategory: "general", conflictWithRule: false });
    expect(byId.s2).toMatchObject({ status: "corrected", finalCategory: "general", conflictWithRule: true });
    expect(s.mastery.general.attempts).toBe(1);
  });

  describe("mastery stage progression", () => {
    const quizzes = (days: number[]) => days.map((d, i) => quizEv(`q${i}`, day(d), "페트병", "pet", true));

    it("active → practicing (m>=0.55, attempts>=2)", () => {
      expect(deriveFeedbackState(quizzes([0]), prefs(), NOW).mastery.pet.stage).toBe("active");
      const s = deriveFeedbackState(quizzes([0, 0, 0]), prefs(), NOW).mastery.pet;
      near(s.score, 0.794);
      expect(s).toMatchObject({ stage: "practicing", stageNum: 2 });
    });

    it("practicing → mastered (m>=0.8 and 3 distinct correct days)", () => {
      const s = deriveFeedbackState(quizzes([0, 1, 2, 3]), prefs(), NOW).mastery.pet;
      near(s.score, 0.866);
      expect(s).toMatchObject({ stage: "mastered", stageNum: 3, distinctCorrectDays: 4 });
    });

    it("high score on a single day stays practicing", () => {
      const s = deriveFeedbackState(quizzes([0, 0, 0, 0]), prefs(), NOW).mastery.pet;
      expect(s.score).toBeGreaterThanOrEqual(HARD_LIMITS.THETA_MASTERED);
      expect(s).toMatchObject({ stage: "practicing", distinctCorrectDays: 1 });
    });

    it("mastered → graduated only when graduatedConfirmed is set", () => {
      const p = prefs({ graduatedConfirmed: { pet: day(5) } });
      const s = deriveFeedbackState(quizzes([0, 1, 2, 3]), p, NOW);
      expect(s.mastery.pet).toMatchObject({ stage: "graduated", stageNum: 4 });
      expect(s.mastery.can.stage).toBe("active");
    });

    it("graduation flag without enough mastery score does not graduate", () => {
      const s = deriveFeedbackState([], prefs({ graduatedConfirmed: { pet: day(5) } }), NOW);
      expect(s.mastery.pet.stage).toBe("active");
    });

    it("LABEL_CONFIRMED alone caps mastery below mastered and requires an independent answer", () => {
      const evs: DomainEvent[] = [];
      for (let d = 0; d < 8; d++) {
        evs.push(scanEv(`s${d}`, day(d), "페트병"), confirmEv(`c${d}`, day(d), `s${d}`, "pet"));
      }
      const s = deriveFeedbackState(evs, prefs(), NOW);
      expect(s.mastery.pet.score).toBeLessThanOrEqual(0.72);
      expect(s.mastery.pet.stage).toBe("practicing");
    });
  });
});

describe("checkRuleConflict (anti-sycophancy)", () => {
  it("flags chicken bone marked as food", () => {
    const r = checkRuleConflict("치킨뼈", "food", false);
    expect(r.conflict).toBe(true);
    expect(r.officialCat).toBe("general");
    expect(r.reason).toContain("일반쓰레기");
  });

  it("accepts the official category", () => {
    expect(checkRuleConflict("치킨뼈", "general", false)).toEqual({ conflict: false, officialCat: "general", reason: "" });
  });

  it("flags clean PET bottle marked as general", () => {
    const r = checkRuleConflict("페트병", "general", false);
    expect(r).toMatchObject({ conflict: true, officialCat: "pet" });
  });

  it("honors contamination override on recyclables", () => {
    expect(checkRuleConflict("과자 봉지", "general", true)).toEqual({ conflict: false, officialCat: "general", reason: "" });
    expect(checkRuleConflict("과자 봉지", "general", false)).toMatchObject({ conflict: true, officialCat: "vinyl" });
    expect(checkRuleConflict("과자 봉지", "vinyl", true)).toMatchObject({ conflict: true, officialCat: "general" });
  });

  it("does not apply contamination override to non-dirty-recyclable categories", () => {
    expect(checkRuleConflict("페트병", "pet", true).conflict).toBe(false);
  });

  it("reports no conflict for unknown items", () => {
    expect(checkRuleConflict("zzzqqq", "food", false)).toEqual({ conflict: false, officialCat: null, reason: "" });
  });
});

describe("notification and question budgets", () => {
  const notifPrefs = prefs({ notify: true });
  const stateWithNotifs = (n: number) =>
    deriveFeedbackState(Array.from({ length: n }, (_, i) => notifEv(`n${i}`, day(14, 9 + i))), notifPrefs, NOW);
  const at = (h: number) => new Date(2025, 0, 15, h, 0, 0);

  it("enforces N_DAY_NOTIF = 3 per day", () => {
    expect(HARD_LIMITS.N_DAY_NOTIF).toBe(3);
    expect(canDispatchNotification(stateWithNotifs(2), notifPrefs, at(12)).allowed).toBe(true);
    expect(canDispatchNotification(stateWithNotifs(3), notifPrefs, at(12)).allowed).toBe(false);
  });

  it("counts only today's notifications", () => {
    const evs = [0, 1, 2].map((i) => notifEv(`n${i}`, day(13)));
    expect(canDispatchNotification(deriveFeedbackState(evs, notifPrefs, NOW), notifPrefs, at(12)).allowed).toBe(true);
  });

  it("blocks when notifications are disabled", () => {
    const off = prefs({ notify: false });
    expect(canDispatchNotification(deriveFeedbackState([], off, NOW), off, at(12)).allowed).toBe(false);
  });

  it("applies wrap-around quiet hours 22~7", () => {
    const s = stateWithNotifs(0);
    const allowed = (h: number) => canDispatchNotification(s, notifPrefs, at(h)).allowed;
    expect(allowed(22)).toBe(false);
    expect(allowed(23)).toBe(false);
    expect(allowed(0)).toBe(false);
    expect(allowed(6)).toBe(false);
    expect(allowed(7)).toBe(true);
    expect(allowed(12)).toBe(true);
    expect(allowed(21)).toBe(true);
  });

  it("applies non-wrapping quiet hours", () => {
    const p = prefs({ notify: true, quietStartHour: 1, quietEndHour: 5 });
    const s = deriveFeedbackState([], p, NOW);
    expect(canDispatchNotification(s, p, at(3)).allowed).toBe(false);
    expect(canDispatchNotification(s, p, at(5)).allowed).toBe(true);
    expect(canDispatchNotification(s, p, at(23)).allowed).toBe(true);
  });

  it("enforces Q_MAX_PER_DAY = 2 for hold questions without counting hint-free scaffolds", () => {
    expect(HARD_LIMITS.Q_MAX_PER_DAY).toBe(2);
    const one = deriveFeedbackState([askEv("a1", day(14, 9), false), askEv("sc1", day(14, 9), true), askEv("sc2", day(14, 10), true)], prefs(), NOW);
    const two = deriveFeedbackState([askEv("a1", day(14, 9), false), askEv("a2", day(14, 10), false)], prefs(), NOW);
    expect(one.todayQuestions).toBe(1);
    expect(shouldAskQuestion(one, "can")).toBe(true);
    expect(shouldAskQuestion(two, "can")).toBe(false);
    expect(shouldAskQuestion(two, null)).toBe(false);
  });

  it("silences questions for graduated categories only", () => {
    const p = prefs({ graduatedConfirmed: { pet: day(5) } });
    const evs = [0, 1, 2, 3].map((d) => quizEv(`q${d}`, day(d), "페트병", "pet", true));
    const s = deriveFeedbackState(evs, p, NOW);
    expect(shouldAskQuestion(s, "pet")).toBe(false);
    expect(shouldAskQuestion(s, "can")).toBe(true);
    expect(shouldAskQuestion(s, null)).toBe(true);
  });
});

describe("formatSafeNutrition", () => {
  it("returns Korean daily reference percentages", () => {
    const rows = formatSafeNutrition({ kcal: 500, sugar_g: 25, sodium_mg: 1000, protein_g: 27.5, carb_g: 162 });
    const by = Object.fromEntries(rows.map((r) => [r.key, r]));
    expect(rows.map((r) => r.key)).toEqual(["kcal", "sugar_g", "sodium_mg", "sat_fat_g", "protein_g", "fiber_g", "carb_g", "fat_g"]);
    expect(by.kcal).toEqual({ key: "kcal", label: "열량", value: 500, unit: "kcal", dvPct: 25 });
    expect(by.sugar_g.dvPct).toBe(25);
    expect(by.sodium_mg.dvPct).toBe(50);
    expect(by.protein_g.dvPct).toBe(50);
    expect(by.carb_g.dvPct).toBe(50);
    expect(by.fat_g).toMatchObject({ value: null, dvPct: null });
  });

  it("handles missing and NaN values and contains no subjective health labels", () => {
    const rows = formatSafeNutrition({ kcal: Number.NaN, sugar_g: null });
    expect(rows.every((r) => r.value === null && r.dvPct === null)).toBe(true);
    expect(formatSafeNutrition(undefined)).toHaveLength(8);
    expect(JSON.stringify(rows)).not.toMatch(/건강|좋|나쁨|나쁜|위험/);
  });
});

describe("kb", () => {
  it("matchKB picks the longest matching keyword ignoring whitespace", () => {
    const m = matchKB("커피 봉지");
    expect(m.key).toBe("커피 봉지");
    expect(m.len).toBe(4);
    expect(m.entry?.cat).toBe("vinyl");
    expect(m.norm).toBe("커피봉지");
    expect(matchKB("치킨뼈 먹고 남음").key).toBe("치킨뼈");
    expect(matchKB("치킨뼈").entry?.cat).toBe("general");
    expect(matchKB("오염된 비닐").entry?.cat).toBe("general");
  });

  it("matchKB returns null entry when nothing matches", () => {
    expect(matchKB("zzzqqq")).toMatchObject({ entry: null, key: "", len: 0 });
  });

  it("KB keyword choice is the global maximum length", () => {
    const text = "페트병 커피봉지";
    const m = matchKB(text);
    const lens = KB.flatMap((e) => e.k.map((k) => k.replace(/\s/g, ""))).filter((k) => text.replace(/\s/g, "").includes(k)).map((k) => k.length);
    expect(m.len).toBe(Math.max(...lens));
  });

  describe("mergeRegionalRule", () => {
    const rule: RegionalRuleRecord = {
      id: "서울 강남구",
      sido: "서울",
      sigungu: "강남구",
      placeType: "문전",
      exhaustPlace: "집앞",
      lifeDay: "월+화",
      lifeStart: "18:00",
      lifeEnd: "22:00",
      lifeMethod: "",
      recycleDay: "수+금",
      recycleStart: "19:00",
      recycleEnd: "23:00",
      recycleMethod: "",
      foodDay: "매일",
      foodMethod: "",
      noCollectDay: "",
      refDate: "2020-10-01",
      dept: "",
      tel: "",
      areaCount: 1,
    };
    const home = {
      regionId: "서울 강남구",
      recycleDays: ["목"],
      recycleTime: "21:00",
      generalDays: ["일", "화"],
      buildingNote: "지하 1층",
      confirmedAt: Date.UTC(2025, 0, 10, 12),
    };

    it("falls back to national when no rule or home schedule", () => {
      const g = mergeRegionalRule("pet", null, null);
      expect(g).toMatchObject({ layer: "national", freshness: "official_guide" });
    });

    it("uses sigungu public rule over national, by category group", () => {
      const rec = mergeRegionalRule("pet", rule, null);
      expect(rec).toMatchObject({ layer: "sigungu", freshness: "public_needs_confirm", scheduleLine: "수·금 19:00~23:00", placeLine: "문전 · 집앞" });
      expect(rec.sourceNote).toContain("2020-10-01");
      expect(mergeRegionalRule("general", rule, null).scheduleLine).toBe("월·화 18:00~22:00");
      expect(mergeRegionalRule("food", rule, null).scheduleLine).toContain("매일");
    });

    it("home schedule beats sigungu and national", () => {
      const rec = mergeRegionalRule("pet", rule, home);
      expect(rec).toMatchObject({ layer: "home", freshness: "user_confirmed", scheduleLine: "목 21:00", placeLine: "지하 1층" });
      expect(rec.sourceNote).toContain("2025-01-10");
      expect(mergeRegionalRule("general", rule, home).scheduleLine).toBe("일·화 21:00");
      expect(mergeRegionalRule("pet", null, home).layer).toBe("home");
    });

    it("home schedule for a different region does not override the public rule", () => {
      expect(mergeRegionalRule("pet", rule, { ...home, regionId: "부산 중구" }).layer).toBe("sigungu");
    });

    it("home schedule with no days reads as everyday", () => {
      expect(mergeRegionalRule("pet", null, { ...home, recycleDays: [] }).scheduleLine).toBe("매일 21:00");
    });
  });
});

describe("achievements", () => {
  const ev = (events: DomainEvent[], p = prefs()) => ({ s: deriveFeedbackState(events, p, NOW), p });
  const unlocked = (events: DomainEvent[], p = prefs()) => {
    const { s, p: pp } = ev(events, p);
    return evaluateAchievements(s, pp);
  };

  it("evaluates every defined achievement", () => {
    const m = unlocked([]);
    expect(Object.keys(m).sort()).toEqual(ACHIEVEMENTS.map((a) => a.id).sort());
    expect(Object.values(m).every((v) => v === false)).toBe(true);
  });

  it("a01 unlocks once a label is confirmed", () => {
    expect(unlocked([scanEv("s1", day(14), "페트병")]).a01).toBe(false);
    expect(unlocked([scanEv("s1", day(14), "페트병"), confirmEv("c1", day(14), "s1", "pet")]).a01).toBe(true);
  });

  it("a09 unlocks at 3 distinct correct days, not 2", () => {
    const q = (days: number[]) => days.map((d, i) => quizEv(`q${i}`, day(d), "페트병", "pet", true));
    expect(unlocked(q([0, 1])).a09).toBe(false);
    expect(unlocked(q([0, 0, 1])).a09).toBe(false);
    expect(unlocked(q([0, 1, 2])).a09).toBe(true);
  });

  it("a12 requires a confirmed graduation", () => {
    expect(unlocked([]).a12).toBe(false);
    expect(unlocked([], prefs({ graduatedConfirmed: { pet: day(1) } })).a12).toBe(true);
  });

  it("a14 requires a moving box", () => {
    expect(unlocked([]).a14).toBe(false);
    const box = { id: "m1", regionId: "r", archivedAt: day(1), graduatedCats: [] as CategoryId[], note: "" };
    expect(unlocked([], prefs({ movingBoxes: [box] })).a14).toBe(true);
  });

  it("a22 requires weekly review seen", () => {
    expect(unlocked([]).a22).toBe(false);
    expect(unlocked([], prefs({ weeklyReviewSeenAt: day(3) })).a22).toBe(true);
  });

  it("a23 requires a held scan that the user corrected", () => {
    const held = scanEv("s1", day(1), "이상한물건", { hold: true, category: null });
    expect(unlocked([held]).a23).toBe(false);
    expect(unlocked([held, correctEv("c1", day(1), "s1", null, "general", false)]).a23).toBe(true);
    const notHeld = scanEv("s1", day(1), "이상한물건");
    expect(unlocked([notHeld, correctEv("c1", day(1), "s1", "pet", "general", false)]).a23).toBe(false);
  });

  it("a25 requires a saved home schedule", () => {
    expect(unlocked([]).a25).toBe(false);
    const hs = { regionId: "r", recycleDays: [], recycleTime: "", generalDays: [], buildingNote: "", confirmedAt: day(1) };
    expect(unlocked([], prefs({ homeSchedule: hs })).a25).toBe(true);
  });

  it("a26 needs hint-free practice today with zero scans today", () => {
    expect(unlocked([]).a26).toBe(false);
    expect(unlocked([quizEv("q1", day(14, 9), "페트병", "pet", true)]).a26).toBe(true);
    expect(unlocked([quizEv("q1", day(14, 9), "페트병", "pet", true, false)]).a26).toBe(false);
    expect(unlocked([quizEv("q1", day(14, 9), "페트병", "pet", true), scanEv("s1", day(14, 10), "페트병")]).a26).toBe(false);
    // 어제의 연습만 있고 오늘 연습이 없으면 a26 미달성
    expect(unlocked([quizEv("q1", day(13, 9), "페트병", "pet", true), scanEv("s1", day(13, 10), "페트병")]).a26).toBe(false);
  });

  it("isDecorUnlocked respects achievement gates", () => {
    const skin = (id: string) => DECOR.find((d) => d.type === "skin" && d.id === id)!;
    expect(isDecorUnlocked(skin("green"), {})).toBe(true);
    expect(isDecorUnlocked(skin("sky"), {})).toBe(false);
    expect(isDecorUnlocked(skin("sky"), { a01: false })).toBe(false);
    expect(isDecorUnlocked(skin("sky"), { a01: true })).toBe(true);
    expect(isDecorUnlocked(skin("rose"), { a01: true })).toBe(false);
    expect(isDecorUnlocked(skin("rose"), { a12: true })).toBe(true);
  });

  it("every decor gate references an existing achievement", () => {
    const ids = new Set(ACHIEVEMENTS.map((a) => a.id));
    for (const d of DECOR) if (d.reqAchievement) expect(ids.has(d.reqAchievement)).toBe(true);
  });
});

describe("stats", () => {
  const mk = (over: Partial<MaterializedScan>): MaterializedScan => ({
    id: "x",
    ts: day(14),
    item: "i",
    inputText: "i",
    predictedCategory: "pet",
    finalCategory: "pet",
    material: "",
    confidence: 0.9,
    hold: false,
    status: "confirmed",
    conflictWithRule: false,
    contamination: false,
    source: "text",
    via: "keyword",
    blobId: null,
    piiBlurred: false,
    topCandidates: [],
    ocrMarks: [],
    barcode: null,
    productId: null,
    steps: [],
    caution: "",
    ruleLayer: "national",
    ...over,
  });

  it("wilson95 matches known Wilson intervals", () => {
    expect(wilson95(0, 0)).toEqual([null, null]);
    const [lo, hi] = wilson95(5, 10) as [number, number];
    expect(lo).toBeCloseTo(0.2366, 3);
    expect(hi).toBeCloseTo(0.7634, 3);
    const [lo0, hi0] = wilson95(0, 10) as [number, number];
    expect(lo0).toBeCloseTo(0, 6);
    expect(hi0).toBeCloseTo(0.2775, 3);
    const [loN, hiN] = wilson95(10, 10) as [number, number];
    expect(loN).toBeCloseTo(0.7225, 3);
    expect(hiN).toBeCloseTo(1, 6);
  });

  it("computeCategoryShares counts valid scans, sorts desc and brackets share by CI", () => {
    expect(computeCategoryShares([])).toEqual([]);
    const shares = computeCategoryShares([
      mk({ id: "1" }),
      mk({ id: "2" }),
      mk({ id: "3", finalCategory: "can" }),
      mk({ id: "4", finalCategory: null }),
    ]);
    expect(shares.map((s) => [s.cat, s.count])).toEqual([["pet", 2], ["can", 1]]);
    expect(shares[0].share).toBeCloseTo(2 / 3, 10);
    expect(shares[1].share).toBeCloseTo(1 / 3, 10);
    for (const s of shares) {
      expect(s.lo).toBeLessThanOrEqual(s.share);
      expect(s.hi).toBeGreaterThanOrEqual(s.share);
    }
  });

  it("computeLast14Days returns 14 consecutive local days ending today", () => {
    const scans = [
      mk({ id: "a", ts: day(14, 8) }),
      mk({ id: "b", ts: day(14, 20) }),
      mk({ id: "c", ts: day(1), finalCategory: "can" }),
      mk({ id: "d", ts: day(0) }),
      mk({ id: "e", ts: day(14), finalCategory: null }),
    ];
    const d = computeLast14Days(scans, NOW);
    expect(d).toHaveLength(14);
    expect(d[0].key).toBe("2025-01-02");
    expect(d[13].key).toBe("2025-01-15");
    expect(d[13].label).toBe("15");
    expect(d[13].counts.pet).toBe(2);
    expect(d[13].total).toBe(2);
    expect(d[0].counts.can).toBe(1);
    expect(d.reduce((s, x) => s + x.total, 0)).toBe(3);
  });

  it("computeLast14Days crosses month boundaries", () => {
    const d = computeLast14Days([], new Date(2025, 1, 3, 12).getTime());
    expect(d[0]).toMatchObject({ key: "2025-01-21", label: "21" });
    expect(d[13].key).toBe("2025-02-03");
  });

  it("computeECE is null without labeled scans", () => {
    expect(computeECE([])).toEqual({ ece: null, bins: [] });
    expect(computeECE([mk({ status: "unconfirmed" })])).toEqual({ ece: null, bins: [] });
  });

  it("computeECE = Σ (n_bin/N)·|acc − avgConf| over non-empty bins", () => {
    const scans = [
      mk({ id: "1", confidence: 0.9 }),
      mk({ id: "2", confidence: 0.9 }),
      mk({ id: "3", confidence: 0.9 }),
      mk({ id: "4", confidence: 0.9, finalCategory: "can", status: "corrected" }),
      mk({ id: "5", confidence: 0.5 }),
      mk({ id: "6", confidence: 0.5, finalCategory: "can", status: "corrected" }),
      mk({ id: "7", confidence: 0.1, status: "unconfirmed" }),
      mk({ id: "8", confidence: 0.9, predictedCategory: null }),
    ];
    const { ece, bins } = computeECE(scans);
    expect(bins.map((b) => b.range)).toEqual(["40~60%", "80~100%"]);
    expect(bins[0]).toMatchObject({ n: 2, acc: 0.5 });
    expect(bins[1]).toMatchObject({ n: 4, acc: 0.75 });
    expect(bins[1].avgConf).toBeCloseTo(0.9, 10);
    expect(ece).toBeCloseTo((4 / 6) * 0.15, 10);
  });
});

describe("RecommenderEngine (synthetic fixture)", () => {
  const prod = (id: string, name: string, brand: string, category: string, health: number, isNew = false): CatalogProduct => ({
    id,
    name,
    brand,
    category,
    is_new: isNew,
    flavor: { sweet: 0.5, salty: 0.5, spicy: 0.1, rich: 0.5 },
    nutrition: {},
    health: { score: health, grade: "B", index: health },
  });
  const catalog: CatalogProduct[] = [
    prod("p1", "새우깡", "농심", "과자", 50),
    prod("p2", "감자칩", "오리온", "과자", 60),
    prod("p3", "초코과자", "롯데", "과자", 40),
    prod("p4", "사이다", "칠성", "음료", 80),
    prod("p5", "콜라", "코카", "음료", 30),
    prod("p6", "라면", "농심", "라면·간편식", 20),
    prod("p7", "통밀과자", "오리온", "과자", 95),
    prod("p8", "견과바", "농심", "과자", 85),
    prod("n1", "신상 요거트칩", "해태", "과자", 90, true),
    prod("n2", "신상 탄산수", "칠성", "음료", 70, true),
    prod("n3", "신상 젤리", "롯데", "과자", 50, true),
    prod("n4", "신상 라면", "농심", "라면·간편식", 40, true),
  ];
  const catIdx: Record<string, number> = { 과자: 0, 음료: 1, "라면·간편식": 2 };
  // z = 40·(health/100 − 0.5): the calibrated score depends only on health index.
  const model: RecModel = {
    synthetic_training: true,
    item_ids: catalog.map((c) => c.id),
    item_X: catalog.map((c) => [c.flavor.sweet, c.flavor.salty, c.flavor.spicy, c.flavor.rich]),
    item_emb: catalog.map(() => [1]),
    item_category: catalog.map((c) => catIdx[c.category]),
    stage1_k: 100,
    mmr_lambda: 0.5,
    flav_mean: [0.5, 0.5, 0.1, 0.5],
    user_tower: { hmax: 10, W1: Array.from({ length: 10 }, () => [0]), b1: [0], W2: [[0]], b2: [0] },
    ranker: { intercept: 0, coef: [0, 0, 0, 0, 0, 0, 0, 4], mean: [0, 0, 0, 0, 0, 0, 0, 0.5], std: [1, 1, 1, 1, 1, 1, 1, 0.1] },
    calibration: { chosen: "raw", platt: { a: 1, b: 0 }, isotonic: { x: [0, 1], y: [0, 1] } },
  };
  const engine = new RecommenderEngine();
  engine.init(catalog, model);
  const ratings: Record<string, 1 | -1> = { p1: 1, p2: 1, p3: -1, p4: 1, p5: -1 };

  it("getById resolves catalog entries", () => {
    expect(engine.getById("p7")?.name).toBe("통밀과자");
    expect(engine.getById("nope")).toBeUndefined();
  });

  it("search ranks prefix < name-substring < brand matches, requires all tokens", () => {
    expect(engine.search("")).toEqual([]);
    expect(engine.search("신상").map((p) => p.id)).toEqual(["n3", "n4", "n2", "n1"]);
    expect(engine.search("과자").map((p) => p.id)).toEqual(["p3", "p7"]);
    expect(engine.search("농심").map((p) => p.id)).toEqual(["p6", "p1", "p8", "n4"]);
    expect(engine.search("농심 라면").map((p) => p.id)).toEqual(["p6", "n4"]);
    expect(engine.search("과자", 1)).toHaveLength(1);
    expect(engine.search("없는상품")).toEqual([]);
  });

  it("search places name-prefix matches before substring matches", () => {
    expect(engine.search("신상 젤리")[0].id).toBe("n3");
    const ids = engine.search("라면").map((p) => p.id);
    expect(ids).toEqual(["p6", "n4"]);
  });

  it("coldStartPicks round-robins categories and skips new items", () => {
    expect(engine.coldStartPicks(5).map((p) => p.id)).toEqual(["p1", "p4", "p6", "p2", "p5"]);
    const all = engine.coldStartPicks(50).map((p) => p.id);
    expect(all).toHaveLength(8);
    expect(all.some((id) => id.startsWith("n"))).toBe(false);
  });

  it("rank excludes rated items and orders by calibrated match (k<5: no explore slot)", () => {
    const r = engine.rank(ratings, { k: 3 });
    expect(r.lowData).toBe(false);
    expect(r.items.map((i) => i.id)).toEqual(["p7", "n1", "p8"]);
    expect(r.items.every((i) => !(i.id in ratings))).toBe(true);
    expect(r.items.every((i) => !i.explore)).toBe(true);
    expect(r.items[0].match).toBeGreaterThan(r.items[1].match);
    expect(r.items[1].match).toBeGreaterThan(r.items[2].match);
    expect(r.items.map((i) => i.trace.mmr_rank)).toEqual([1, 2, 3]);
  });

  it("rank adds one deterministic explore item when k>=5", () => {
    const a = engine.rank(ratings, { k: 5 });
    const b = engine.rank(ratings, { k: 5 });
    expect(a.items).toHaveLength(5);
    expect(a.items.filter((i) => i.explore)).toHaveLength(1);
    expect(a.items[4].explore).toBe(true);
    expect(new Set(a.items.map((i) => i.id)).size).toBe(5);
    expect(b.items.map((i) => i.id)).toEqual(a.items.map((i) => i.id));
  });

  it("rank pool 'new' only returns new items and flags low data", () => {
    const r = engine.rank({ p1: 1 }, { k: 3, pool: "new" });
    expect(r.lowData).toBe(true);
    expect(r.items.length).toBe(3);
    expect(r.items.every((i) => i.id.startsWith("n"))).toBe(true);
    expect(engine.rank({}, { k: 3 }).lowData).toBe(true);
  });

  it("radar returns only new items with match >= 0.8, best first", () => {
    const r = engine.radar(ratings);
    expect(r.fewRatings).toBe(false);
    expect(r.items.map((i) => i.id)).toEqual(["n1", "n2"]);
    expect(r.items.every((i) => i.match >= 0.8)).toBe(true);
    const lowOnes = engine.radar(ratings, { threshold: 0 }).items;
    expect(lowOnes.map((i) => i.id)).toEqual(["n1", "n2", "n3", "n4"]);
    expect(lowOnes.find((i) => i.id === "n3")!.match).toBeLessThan(0.8);
  });

  it("radar threshold is inclusive (>=), strict just above", () => {
    const n2 = engine.radar(ratings, { threshold: 0 }).items.find((i) => i.id === "n2")!;
    expect(engine.radar(ratings, { threshold: n2.match }).items.map((i) => i.id)).toContain("n2");
    expect(engine.radar(ratings, { threshold: n2.match + 1e-9 }).items.map((i) => i.id)).not.toContain("n2");
    expect(engine.radar(ratings, { k: 1 }).items.map((i) => i.id)).toEqual(["n1"]);
  });

  it("radar stays silent with too few ratings or no likes", () => {
    expect(engine.radar({ p1: 1, p2: 1 })).toEqual({ items: [], fewRatings: true });
    expect(engine.radar({ p1: -1, p2: -1, p3: -1, p4: -1, p5: -1 })).toEqual({ items: [], fewRatings: true });
  });

  it("alternatives: same occasion group, health >= base, unrated, with healthDelta", () => {
    const alts = engine.alternatives("p1", {}, 10);
    expect(alts.map((a) => a.id)).toEqual(["p7", "n1", "p8", "p2", "n3"]);
    expect(alts.map((a) => a.healthDelta)).toEqual([45, 40, 35, 10, 0]);
    expect(alts.some((a) => ["p3", "p4", "p6"].includes(a.id))).toBe(false);
    expect(engine.alternatives("p1", {}, 2).map((a) => a.id)).toEqual(["p7", "n1"]);
    expect(engine.alternatives("p1", { p7: 1 }, 10).map((a) => a.id)).not.toContain("p7");
    expect(engine.alternatives("missing", {})).toEqual([]);
  });

  it("alternatives for a drink never cross into snacks", () => {
    expect(engine.alternatives("p5", {}, 10).map((a) => a.id)).toEqual(["p4", "n2"]);
  });

  it("returns empty results before init", () => {
    const e = new RecommenderEngine();
    expect(e.rank({})).toEqual({ items: [], lowData: true });
    expect(e.radar({})).toEqual({ items: [], fewRatings: true });
    expect(e.alternatives("p1", {})).toEqual([]);
  });
});

describe("cryptoBackup", () => {
  const payload = { version: 3, items: ["페트병", "치킨뼈"], nested: { n: 1 } };

  it("round-trips with the matching password", async () => {
    const enc = await encryptBackup(payload, "areum-pass");
    expect(enc.startsWith("AREUM_V3_ENC:")).toBe(true);
    expect(enc).not.toContain("치킨뼈");
    await expect(decryptBackup(enc, "areum-pass")).resolves.toEqual(payload);
  });

  it("uses a fresh salt/iv per encryption", async () => {
    const a = await encryptBackup(payload, "areum-pass");
    const b = await encryptBackup(payload, "areum-pass");
    expect(a).not.toBe(b);
  });

  it("rejects a wrong password", async () => {
    const enc = await encryptBackup(payload, "areum-pass");
    await expect(decryptBackup(enc, "wrong-pass")).rejects.toThrow();
  });

  it("rejects short passwords on encrypt", async () => {
    await expect(encryptBackup(payload, "abc")).rejects.toThrow("4자 이상");
    await expect(encryptBackup(payload, "")).rejects.toThrow("4자 이상");
    await expect(encryptBackup(payload, "abcd")).resolves.toMatch(/^AREUM_V3_ENC:/);
  });

  it("rejects content without the backup prefix", async () => {
    await expect(decryptBackup('{"plain":true}', "areum-pass")).rejects.toThrow("암호화 백업");
  });
});
