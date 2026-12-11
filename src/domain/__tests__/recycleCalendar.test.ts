import { describe, expect, it } from "vitest";
import { buildRecycleCalendar, extractCollectionWeekdays } from "../recycleCalendar";

describe("1인가구 분리수거 추천 달력 계산", () => {
  it("공공 규칙 문자열에서 재활용 배출 요일을 정확히 뽑는다", () => {
    expect(extractCollectionWeekdays("화+목+토")).toEqual(["화", "목", "토"]);
    expect(extractCollectionWeekdays("매일")).toHaveLength(7);
    expect(extractCollectionWeekdays("")).toEqual(["화", "목", "토"]);
  });

  it("기준일 이후 수거일과 주기가 겹치는 날짜가 더 진한 추천 강도(3~4)를 받는다", () => {
    const cal = buildRecycleCalendar({
      year: 2026,
      monthIndex: 11, // 2026-12
      anchorIso: "2026-12-01",
      pace: "average",
      collectionDays: ["화", "목", "토"],
    });

    const anchorCell = cal.cells.find((c) => c.iso === "2026-12-01");
    expect(anchorCell?.isAnchor).toBe(true);
    expect(anchorCell?.intensity).toBe(0);

    // Day+1 right after disposing should stay calm (not falsely marked optimal)
    const nextDay = cal.cells.find((c) => c.iso === "2026-12-02");
    expect(nextDay?.intensity).toBeLessThanOrEqual(1);

    // Later collection days aligned with 4-day / 7-day / 12-day cycles get high intensity
    expect(cal.topRecommendedDates.length).toBeGreaterThanOrEqual(3);
    expect(cal.topRecommendedDates.every((d) => d.intensity >= 3)).toBe(true);
    expect(cal.topRecommendedDates.every((d) => d.isCollectionDay)).toBe(true);
  });

  it("배달·음료 잦음 패턴은 미니멀 패턴보다 고강도 추천일 수가 더 많다", () => {
    const frequent = buildRecycleCalendar({
      year: 2026,
      monthIndex: 11,
      anchorIso: "2026-12-01",
      pace: "frequent",
      collectionDays: ["월", "수", "금"],
    });
    const light = buildRecycleCalendar({
      year: 2026,
      monthIndex: 11,
      anchorIso: "2026-12-01",
      pace: "light",
      collectionDays: ["월", "수", "금"],
    });

    const freqHigh = frequent.cells.filter((c) => c.inMonth && c.intensity >= 3).length;
    const lightHigh = light.cells.filter((c) => c.inMonth && c.intensity >= 3).length;
    expect(freqHigh).toBeGreaterThan(lightHigh);
  });
});
