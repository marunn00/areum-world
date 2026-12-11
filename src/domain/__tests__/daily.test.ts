import { describe, expect, it } from "vitest";
import {
  composeTodayBoard,
  deriveDailyState,
  diffRegionalRules,
  isDuringOuting,
  makeDailyItemPayload,
  maskFreeText,
  parseIcsAwayWindows,
  planDisposal,
} from "../daily";
import { extractScheduleFromPublicRule, runLocalAgent } from "../agent";
import { deriveFeedbackState } from "../feedbackLoop";
import { DEFAULT_PREFS, DomainEventSchema, type DomainEvent, type UserPrefs } from "../schemas";
import type { RegionalRuleRecord } from "../kb";

// 2025-01-06은 월요일
const at = (d: number, h: number, m = 0) => new Date(2025, 0, d, h, m).getTime();
const base = (id: string, ts: number) => ({ id, ts, tz_offset_min: 0, schema_ver: 1 as const });
const schedule = (over: Partial<NonNullable<UserPrefs["homeSchedule"]>> = {}): UserPrefs["homeSchedule"] => ({
  regionId: "r1",
  recycleDays: ["월"],
  recycleTime: "20:00",
  generalDays: [],
  buildingNote: "",
  confirmedAt: 0,
  ...over,
});
const away = (id: string, day: string, startMin: number, endMin: number, ts = at(6, 7)): DomainEvent => ({
  ...base(id, ts),
  type: "AWAY_WINDOWS_SET",
  payload: { day, windows: [{ startMin, endMin }], source: "manual" },
});

describe("개인정보 경계", () => {
  it("자유 입력의 전화·주소·이메일·동호수를 저장 전에 가린다", () => {
    const { text } = maskFreeText("010-1234-5678 a.b@mail.com 101동 1203호 관악로 145 우유");
    expect(text).not.toMatch(/1234|5678|mail|101|1203|145/);
    expect(text).toContain("우유");
  });

  it.each([
    "110-123-456789",
    "+82 10-1234-5678",
    "10-1234-5678",
    "010/1234/5678",
    "010,1234,5678",
    "잠실동 12",
    "3층 1234",
    "05510",
    "901231",
    "비번 1234",
  ])(
    "구분자가 섞인 번호·동네 주소도 가린다: %s",
    (raw) => {
      expect(maskFreeText(`메모 ${raw}`).text).not.toMatch(/\d{2,}/);
    }
  );

  it("목록 항목 생성 경로는 가린 라벨만 내보낸다", () => {
    const p = makeDailyItemPayload("shopping", "두부 010 9876 5432", { nowTs: at(6, 9) });
    expect(p?.label).not.toMatch(/9876|5432/);
    expect(makeDailyItemPayload("shopping", "   ")).toBeNull();
  });

  it("숫자 없는 시·구 + 동 이름도 가린다", () => {
    expect(maskFreeText("송파구 잠실동 두부").text).toBe("[주소] 두부");
  });

  it(".ics에서 시간 창만 남기고 제목·장소·참석자는 버린다", () => {
    const ics = [
      "BEGIN:VCALENDAR",
      "BEGIN:VEVENT",
      "SUMMARY:병원 진료 김철수",
      "LOCATION:서울 관악구 관악로 1",
      "ATTENDEE:mailto:x@y.com",
      "DTSTART:20250106T090000",
      "DTEND:20250106T183000",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "SUMMARY:야간 약속",
      "DTSTART:20250107T220000",
      "DTEND:20250108T010000",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "SUMMARY:공휴일",
      "DTSTART;VALUE=DATE:20250110",
      "DTEND;VALUE=DATE:20250111",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    const w = parseIcsAwayWindows(ics, at(6, 0));
    expect(w).toEqual([
      { day: "2025-01-06", startMin: 540, endMin: 1110 },
      { day: "2025-01-07", startMin: 1320, endMin: 1440 },
      { day: "2025-01-08", startMin: 0, endMin: 60 },
    ]);
    expect(JSON.stringify(w)).not.toMatch(/병원|김철수|관악|mailto/);
  });

  it("저장 스키마가 시간 창 이벤트의 추가 필드(제목)를 떨어뜨린다", () => {
    const parsed = DomainEventSchema.parse({
      ...base("e1", at(6, 7)),
      type: "AWAY_WINDOWS_SET",
      payload: { day: "2025-01-06", windows: [{ startMin: 0, endMin: 60, title: "회의" }], source: "ics", title: "회의" },
    });
    expect(JSON.stringify(parsed)).not.toContain("회의");
  });
});

describe("일정 변동 재조정", () => {
  it("배출 시간에 외출 중이면 같은 날 귀가 후로 옮긴다", () => {
    const p = planDisposal(schedule(), "recycle", [{ day: "2025-01-06", startMin: 1080, endMin: 1290 }], at(6, 8));
    expect(p).toMatchObject({ day: "2025-01-06", timeMin: 1290, shifted: true });
  });

  it("그날 자정까지 집에 없으면 다음 배출 요일로 넘긴다", () => {
    const p = planDisposal(schedule(), "recycle", [{ day: "2025-01-06", startMin: 1000, endMin: 1440 }], at(6, 8));
    expect(p).toMatchObject({ day: "2025-01-13", timeMin: 1200, shifted: true });
    expect(p?.reason).toContain("월요일은");
  });

  it("일정이 없으면 평소 시간 그대로다", () => {
    expect(planDisposal(schedule(), "recycle", [], at(6, 8))).toMatchObject({ day: "2025-01-06", timeMin: 1200, shifted: false });
  });

  it("배출 시각이 지나도 표시 시각이 현재 시각으로 흔들리지 않는다", () => {
    expect(planDisposal(schedule(), "recycle", [], at(6, 21, 7))).toMatchObject({ day: "2025-01-06", timeMin: 1200 });
  });

  it("이미 처리한 날은 다음 배출 요일로 넘어간다", () => {
    expect(planDisposal(schedule(), "recycle", [], at(6, 21), new Set(["2025-01-06"]))?.day).toBe("2025-01-13");
  });

  it("직접 넣은 외출은 캘린더를 다시 가져와도 남는다", () => {
    const manual = away("m1", "2025-01-06", 1080, 1290, at(6, 7));
    const icsClear: DomainEvent = { ...base("c1", at(6, 8)), type: "AWAY_WINDOWS_SET", payload: { day: "2025-01-06", windows: [], source: "ics" } };
    expect(deriveDailyState([manual, icsClear], at(6, 9)).awayWindows).toEqual([{ day: "2025-01-06", startMin: 1080, endMin: 1290 }]);
  });
});

describe("오늘 판", () => {
  const prefs: UserPrefs = { ...DEFAULT_PREFS, regionId: "r1", homeSchedule: schedule() };

  it("미루기는 한 번만, 한 시간 뒤 다시 보이고 완료하면 사라지며 약속 지킨 날이 쌓인다", () => {
    const card = "dispose:recycle:2025-01-06";
    const snoozed: DomainEvent = { ...base("s1", at(6, 19)), type: "BOARD_CARD_RESOLVED", payload: { cardId: card, outcome: "snooze" } };
    const d1 = deriveDailyState([snoozed], at(6, 19, 30));
    expect(composeTodayBoard(prefs, d1, at(6, 19, 30)).cards.find((c) => c.id === card)).toBeUndefined();
    const again = composeTodayBoard(prefs, d1, at(6, 20, 1)).cards.find((c) => c.id === card);
    expect(again?.canSnooze).toBe(false);

    const done: DomainEvent = { ...base("d1", at(6, 20, 5)), type: "BOARD_CARD_RESOLVED", payload: { cardId: card, outcome: "done" } };
    const d2 = deriveDailyState([snoozed, done], at(6, 20, 6));
    expect(composeTodayBoard(prefs, d2, at(6, 20, 6)).cards.find((c) => c.id === card)).toBeUndefined();
    expect(d2.keptDays).toBe(1);
  });

  it("이사 뒤에는 전 동네 일정으로 카드를 띄우지 않는다", () => {
    const moved: UserPrefs = { ...prefs, regionId: "r2" };
    expect(composeTodayBoard(moved, deriveDailyState([], at(6, 9)), at(6, 9)).plans).toEqual([]);
  });

  it("외출 보관함 완료는 실제 외출 시간 안에 했을 때만 약속 지킨 날이 된다", () => {
    const add: DomainEvent = {
      ...base("a1", at(6, 7)),
      type: "DAILY_ITEM_ADDED",
      payload: { itemId: "i1", list: "errand", label: "폐건전지", errandKind: "battery", productId: null, scanId: null },
    };
    const out = away("w1", "2025-01-06", 600, 900);
    const done = (ts: number): DomainEvent => ({
      ...base("r1", ts),
      type: "DAILY_ITEM_RESOLVED",
      payload: { itemId: "i1", outcome: "done", duringOuting: isDuringOuting(deriveDailyState([out], ts).awayWindows, ts) },
    });
    expect(deriveDailyState([add, out, done(at(6, 7, 1))], at(6, 20)).keptDays).toBe(0);
    const kept = [add, out, done(at(6, 11))];
    expect(deriveDailyState(kept, at(6, 20)).keptDays).toBe(1);
    // 나중에 외출 시간을 지워도 이미 지킨 날은 줄지 않는다
    const cleared = away("w2", "2025-01-06", 0, 0, at(6, 21));
    expect(deriveDailyState([...kept, cleared], at(6, 22)).keptDays).toBe(1);
  });

  it("묶음 카드는 건너뛴 뒤 항목 하나를 끝내도 다시 뜨지 않고, 새 항목이 들어오면 다시 뜬다", () => {
    const outing = away("w1", "2025-01-06", 600, 1200);
    const add = (id: string, ts: number): DomainEvent => ({
      ...base(id, ts),
      type: "DAILY_ITEM_ADDED",
      payload: { itemId: id, list: "errand", label: id, errandKind: "other", productId: null, scanId: null },
    });
    const skip: DomainEvent = { ...base("k1", at(6, 9)), type: "BOARD_CARD_RESOLVED", payload: { cardId: "errand:2025-01-06", outcome: "skip" } };
    const doneB: DomainEvent = { ...base("rb", at(6, 9, 30)), type: "DAILY_ITEM_RESOLVED", payload: { itemId: "b", outcome: "done", duringOuting: false } };
    const evs = [outing, add("a", at(6, 7)), add("b", at(6, 8)), skip, doneB];
    const has = (list: DomainEvent[]) => composeTodayBoard(prefs, deriveDailyState(list, at(6, 10)), at(6, 10)).cards.some((c) => c.id.startsWith("errand:"));
    expect(has(evs)).toBe(false);
    expect(has([...evs, add("c", at(6, 9, 45))])).toBe(true);
  });

  it("외출 보관함은 오늘 외출이 있을 때만 카드가 된다", () => {
    const add: DomainEvent = {
      ...base("a1", at(6, 7)),
      type: "DAILY_ITEM_ADDED",
      payload: { itemId: "i1", list: "errand", label: "폐건전지", errandKind: "battery", productId: null, scanId: null },
    };
    const noOuting = composeTodayBoard(prefs, deriveDailyState([add], at(6, 9)), at(6, 9));
    expect(noOuting.cards.some((c) => c.id.startsWith("errand:"))).toBe(false);
    const withOuting = composeTodayBoard(prefs, deriveDailyState([add, away("w1", "2025-01-06", 600, 900)], at(6, 9)), at(6, 9));
    expect(withOuting.cards.find((c) => c.id.startsWith("errand:"))?.itemIds).toEqual(["i1"]);
  });
});

describe("이사 · 로컬 에이전트", () => {
  const sampleRule = (o: Partial<RegionalRuleRecord> = {}): RegionalRuleRecord =>
    ({
      id: "경기도 수원시",
      sido: "경기도",
      sigungu: "수원시",
      placeType: "문전수거",
      exhaustPlace: "집앞",
      lifeDay: "월+수+금",
      lifeStart: "20:00",
      lifeEnd: "23:59",
      lifeMethod: "",
      recycleDay: "월+수+금",
      recycleStart: "20:00",
      recycleEnd: "23:59",
      recycleMethod: "",
      foodDay: "매일",
      foodMethod: "",
      noCollectDay: "일",
      refDate: "2024-01-01",
      dept: "자원순환과",
      tel: "031-000-0000",
      areaCount: 1,
      singleHouseholds: 223781,
      totalHouseholds: 547367,
      singleHouseholdRatio: 40.9,
      ...o,
    }) as RegionalRuleRecord;

  it("전 동네와 다른 규칙만 최대 3개 보여 준다", () => {
    const r = (o: Partial<RegionalRuleRecord>) => sampleRule({ recycleDay: "월", lifeDay: "화", foodDay: "수", exhaustPlace: "집앞", noCollectDay: "토", ...o });
    const diff = diffRegionalRules(r({}), r({ recycleDay: "목", exhaustPlace: "거점", noCollectDay: "일", foodDay: "금" }));
    expect(diff.map((d) => d.label)).toEqual(["재활용 요일", "음식물 요일", "배출 장소"]);
  });

  it("공공 규칙 텍스트에서 재활용·종량제 요일과 시작 시각을 자동 추출한다", () => {
    const extracted = extractScheduleFromPublicRule(sampleRule({ recycleDay: "일+화+목", lifeDay: "매일", recycleStart: "19:30" }));
    expect(extracted.recycleDays).toEqual(["화", "목", "일"]);
    expect(extracted.generalDays).toEqual(["월", "화", "수", "목", "금", "토", "일"]);
    expect(extracted.recycleTime).toBe("19:30");
  });

  it("동네 미설정 상태에서는 1인가구 상위 동네 자동 세팅을 최우선 제안한다", () => {
    const top = sampleRule();
    const daily = deriveDailyState([], at(6, 9));
    const board = composeTodayBoard(DEFAULT_PREFS, daily, at(6, 9));
    const snap = runLocalAgent({
      prefs: DEFAULT_PREFS,
      publicRule: null,
      prevRule: null,
      topRegion: top,
      derived: deriveFeedbackState([], DEFAULT_PREFS, at(6, 9)),
      daily,
      board,
      nowTs: at(6, 9),
    });
    expect(snap.mode).toBe("proactive");
    expect(snap.actions[0]?.kind).toBe("auto_setup_top_region");
    expect(snap.trace.map((t) => t.phase)).toEqual(["감지", "판단", "조치"]);
  });

  it("외출 충돌이 발생하면 action_needed 상태로 전환하고 재조정 근거를 제시한다", () => {
    const p: UserPrefs = { ...DEFAULT_PREFS, regionId: "경기도 수원시", homeSchedule: schedule({ regionId: "경기도 수원시" }) };
    const evs = [away("w1", "2025-01-06", 19 * 60, 22 * 60 + 30)];
    const daily = deriveDailyState(evs, at(6, 10));
    const board = composeTodayBoard(p, daily, at(6, 10));
    const snap = runLocalAgent({
      prefs: p,
      publicRule: sampleRule(),
      prevRule: null,
      topRegion: sampleRule(),
      derived: deriveFeedbackState(evs, p, at(6, 10)),
      daily,
      board,
      nowTs: at(6, 10),
    });
    expect(snap.mode).toBe("action_needed");
    expect(snap.headline).toContain("22:30");
    expect(snap.metrics.shiftedPlans).toBe(1);
  });
});
