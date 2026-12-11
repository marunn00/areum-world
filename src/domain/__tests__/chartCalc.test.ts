import { describe, expect, it } from "vitest";
import {
  buildEvalThresholdModel,
  buildLearnPeriodModel,
  buildNutriCompareModel,
  buildRegionalChartModel,
  formatManCount,
} from "../chartCalc";
import type { CategoryMastery, MaterializedScan } from "../feedbackLoop";
import type { CategoryId } from "../schemas";
import type { CatalogProduct } from "../recommender";

describe("chartCalc deterministic models", () => {
  it("caps regional chart at TOP 10, sorts by chosen metric, and counts stale refDates", () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({
      id: `r-${i}`,
      sido: "서울특별시",
      sigungu: `구${i + 1}`,
      refDate: i < 4 ? "2018-06-01" : i < 8 ? "2019-09-01" : "2020-05-01",
      singleHouseholds: (i + 1) * 10000,
      singleHouseholdRatio: 20 + (12 - i) * 3,
    }));

    const byHouseholds = buildRegionalChartModel(rows, rows, "r-11", "households");
    expect(byHouseholds.bars).toHaveLength(10);
    expect(byHouseholds.bars[0].id).toBe("r-11");
    expect(byHouseholds.bars[0].selected).toBe(true);
    expect(byHouseholds.axisMax).toBeGreaterThanOrEqual(120000);
    expect(byHouseholds.staleSharePct).toBe(100);
    expect(byHouseholds.stalenessBuckets.map((b) => b.count)).toEqual([4, 4, 4]);

    const byRatio = buildRegionalChartModel(rows, rows, "r-0", "ratio");
    expect(byRatio.bars[0].id).toBe("r-0");
    expect(byRatio.axisMax).toBeLessThanOrEqual(100);
    expect(formatManCount(125000)).toBe("12.5만");
  });

  it("builds period-filtered daily bars, donut shares, and mastery sorting", () => {
    const now = new Date("2026-12-11T12:00:00+09:00").getTime();
    const mkScan = (id: string, ts: number, item: string, cat: CategoryId): MaterializedScan =>
      ({
        id,
        ts,
        item,
        inputText: item,
        predictedCategory: cat,
        finalCategory: cat,
        confidence: 0.9,
        hold: false,
        contamination: false,
        status: "confirmed",
        conflictWithRule: false,
      }) as unknown as MaterializedScan;

    const scans: MaterializedScan[] = [
      mkScan("s1", now - 1 * 864e5, "투명 페트병", "pet"),
      mkScan("s2", now - 1 * 864e5, "맥주캔", "can"),
      mkScan("s3", now - 20 * 864e5, "우유팩", "carton"),
    ];
    const mastery = {
      pet: { category: "pet", attempts: 5, correct: 5, independent: 4, score: 0.9, stage: "graduated" },
      can: { category: "can", attempts: 2, correct: 1, independent: 1, score: 0.45, stage: "practicing" },
    } as unknown as Record<CategoryId, CategoryMastery>;

    const d7 = buildLearnPeriodModel(scans, mastery, 7, now);
    expect(d7.daily).toHaveLength(7);
    expect(d7.totalScans).toBe(2);
    expect(d7.peakCount).toBe(2);
    expect(d7.masteryRows[0].cat).toBe("can");
    expect(d7.graduatedOrMasteredCount).toBe(1);

    const d30 = buildLearnPeriodModel(scans, mastery, 30, now);
    expect(d30.totalScans).toBe(3);
  });

  it("parses eval.json thresholds and computes nutrition comparison takeaway", () => {
    const evalModel = buildEvalThresholdModel(
      {
        synthetic: true,
        split: { users: { train: 600, val: 150, test: 150 } },
        stage2_auc: { stage2_ranker: 0.812 },
        alerts: {
          precision_by_threshold: { "0.5": 0.62, "0.8": 0.86, "0.9": 0.93 },
          count_by_threshold: { "0.5": 420, "0.8": 120, "0.9": 34 },
        },
      },
      "0.8"
    );
    expect(evalModel).not.toBeNull();
    expect(evalModel!.active.precisionPct).toBe(86);
    expect(evalModel!.totalVirtualUsers).toBe(900);

    const base = {
      id: "p1",
      name: "기존 라면",
      brand: "A",
      category: "면류",
      is_new: false,
      health: { grade: "D", score: 15 },
      nutrition: { kcal: 500, sodium_mg: 1800, sugar_g: 8, sat_fat_g: 9, protein_g: 9 },
    } as unknown as CatalogProduct;
    const alt = {
      id: "p2",
      name: "건면 라면",
      brand: "B",
      category: "면류",
      is_new: true,
      health: { grade: "B", score: 5 },
      nutrition: { kcal: 360, sodium_mg: 1200, sugar_g: 5, sat_fat_g: 2, protein_g: 12 },
    } as unknown as CatalogProduct;

    const cmp = buildNutriCompareModel(base, alt);
    expect(cmp.rows).toHaveLength(5);
    expect(cmp.axisMaxDv).toBeGreaterThanOrEqual(90);
    expect(cmp.takeaway).toContain("적");
  });
});
