import { CATS } from "./kb";
import type { CategoryId } from "./schemas";
import { dayKey, type CategoryMastery, type LifecycleStage, type MaterializedScan } from "./feedbackLoop";
import type { CatalogProduct } from "./recommender";

export interface RegionalRowLike {
  id: string;
  sido: string;
  sigungu: string;
  refDate?: string | null;
  singleHouseholds?: number | null;
  singleHouseholdRatio?: number | null;
}

export type RegionalMetric = "households" | "ratio";

export interface RegionalBarItem {
  id: string;
  label: string;
  value: number;
  pctOfMax: number;
  households: number;
  ratio: number;
  selected: boolean;
}

export interface StalenessBucket {
  key: string;
  label: string;
  count: number;
  sharePct: number;
}

export interface RegionalChartModel {
  metric: RegionalMetric;
  bars: RegionalBarItem[];
  axisMax: number;
  matchedCount: number;
  totalCount: number;
  topLabel: string;
  topValueText: string;
  selectedLabel: string | null;
  selectedValueText: string | null;
  staleCount: number;
  staleSharePct: number;
  stalenessBuckets: StalenessBucket[];
}

export function formatManCount(n: number): string {
  if (n >= 10000) return `${(n / 10000).toFixed(1)}만`;
  return n.toLocaleString("ko-KR");
}

export function buildRegionalChartModel(
  filteredRows: RegionalRowLike[],
  allRows: RegionalRowLike[],
  selectedId: string | null,
  metric: RegionalMetric
): RegionalChartModel {
  const withData = filteredRows.filter(
    (r) => typeof r.singleHouseholds === "number" && typeof r.singleHouseholdRatio === "number"
  );
  const sorted = [...withData].sort((a, b) => {
    const va = metric === "households" ? a.singleHouseholds ?? 0 : a.singleHouseholdRatio ?? 0;
    const vb = metric === "households" ? b.singleHouseholds ?? 0 : b.singleHouseholdRatio ?? 0;
    return vb - va;
  });
  const top = sorted.slice(0, 10);
  const rawMax = top.reduce(
    (m, r) => Math.max(m, metric === "households" ? r.singleHouseholds ?? 0 : r.singleHouseholdRatio ?? 0),
    0
  );
  const axisMax =
    metric === "ratio"
      ? Math.max(10, Math.min(100, Math.ceil(rawMax / 10) * 10))
      : Math.max(10000, Math.ceil(rawMax / 20000) * 20000);

  const bars: RegionalBarItem[] = top.map((r) => {
    const hh = r.singleHouseholds ?? 0;
    const ratio = r.singleHouseholdRatio ?? 0;
    const value = metric === "households" ? hh : ratio;
    const shortSido = r.sido.replace(/(특별시|광역시|특별자치시|특별자치도|도)$/, "");
    return {
      id: r.id,
      label: `${shortSido} ${r.sigungu}`,
      value,
      pctOfMax: axisMax > 0 ? Math.min(100, (value / axisMax) * 100) : 0,
      households: hh,
      ratio,
      selected: r.id === selectedId,
    };
  });

  const topRow = bars[0];
  const selRow = allRows.find((r) => r.id === selectedId);
  const bucketCounts = { old: 0, y2019: 0, y2020: 0, recent: 0 };
  let staleCount = 0;
  for (const r of allRows) {
    const y = Number((r.refDate || "").slice(0, 4));
    if (!Number.isFinite(y) || y <= 2018) {
      bucketCounts.old += 1;
      staleCount += 1;
    } else if (y === 2019) {
      bucketCounts.y2019 += 1;
      staleCount += 1;
    } else if (y === 2020) {
      bucketCounts.y2020 += 1;
      staleCount += 1;
    } else {
      bucketCounts.recent += 1;
    }
  }
  const totalCount = allRows.length;
  const pct = (c: number) => (totalCount > 0 ? Math.round((c / totalCount) * 1000) / 10 : 0);
  const stalenessBuckets: StalenessBucket[] = [
    { key: "old", label: "2018년 이전", count: bucketCounts.old, sharePct: pct(bucketCounts.old) },
    { key: "y2019", label: "2019년", count: bucketCounts.y2019, sharePct: pct(bucketCounts.y2019) },
    { key: "y2020", label: "2020년", count: bucketCounts.y2020, sharePct: pct(bucketCounts.y2020) },
    { key: "recent", label: "2021년 이후", count: bucketCounts.recent, sharePct: pct(bucketCounts.recent) },
  ].filter((b) => b.count > 0);

  return {
    metric,
    bars,
    axisMax,
    matchedCount: filteredRows.length,
    totalCount,
    topLabel: topRow ? topRow.label : "-",
    topValueText: topRow
      ? metric === "households"
        ? `${formatManCount(topRow.households)}가구`
        : `${topRow.ratio.toFixed(1)}%`
      : "-",
    selectedLabel: selRow ? `${selRow.sido} ${selRow.sigungu}` : null,
    selectedValueText:
      selRow && typeof selRow.singleHouseholds === "number" && typeof selRow.singleHouseholdRatio === "number"
        ? `${formatManCount(selRow.singleHouseholds)}가구 (${selRow.singleHouseholdRatio.toFixed(1)}%)`
        : null,
    staleCount,
    staleSharePct: totalCount > 0 ? Math.round((staleCount / totalCount) * 100) : 0,
    stalenessBuckets,
  };
}

export type LearnPeriodDays = 7 | 14 | 30;

export interface LearnDayBar {
  key: string;
  label: string;
  total: number;
}

export interface LearnCatShare {
  cat: CategoryId;
  label: string;
  color: string;
  count: number;
  share: number;
}

export interface LearnMasteryRow {
  cat: CategoryId;
  label: string;
  color: string;
  scorePct: number;
  stage: LifecycleStage;
  attempts: number;
}

export interface LearnPeriodModel {
  periodDays: LearnPeriodDays;
  totalScans: number;
  peakLabel: string;
  peakCount: number;
  daily: LearnDayBar[];
  axisMax: number;
  shares: LearnCatShare[];
  masteryRows: LearnMasteryRow[];
  stageCounts: Record<LifecycleStage, number>;
  graduatedOrMasteredCount: number;
}

export function buildLearnPeriodModel(
  scans: MaterializedScan[],
  mastery: Record<CategoryId, CategoryMastery>,
  periodDays: LearnPeriodDays,
  nowMs = Date.now()
): LearnPeriodModel {
  const startDay = new Date(nowMs);
  startDay.setHours(0, 0, 0, 0);
  startDay.setDate(startDay.getDate() - (periodDays - 1));
  const cutoff = startDay.getTime();

  const dailyMap = new Map<string, LearnDayBar>();
  const daily: LearnDayBar[] = [];
  for (let i = 0; i < periodDays; i++) {
    const d = new Date(cutoff + i * 864e5);
    const key = dayKey(d.getTime());
    const item: LearnDayBar = { key, label: `${d.getMonth() + 1}/${d.getDate()}`, total: 0 };
    dailyMap.set(key, item);
    daily.push(item);
  }

  const catCounts = new Map<CategoryId, number>();
  let totalScans = 0;
  for (const s of scans) {
    if (s.ts < cutoff || s.ts > nowMs + 864e5) continue;
    const dk = dayKey(s.ts);
    const bucket = dailyMap.get(dk);
    if (bucket) {
      bucket.total += 1;
      totalScans += 1;
      const cat = s.finalCategory ?? s.predictedCategory;
      if (cat && cat in CATS) {
        catCounts.set(cat, (catCounts.get(cat) ?? 0) + 1);
      }
    }
  }

  let peak = daily[0] ?? { label: "-", total: 0 };
  for (const d of daily) {
    if (d.total >= peak.total) peak = d;
  }
  const axisMax = Math.max(2, Math.ceil(peak.total / 2) * 2);

  const shares: LearnCatShare[] = Array.from(catCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([cat, count]) => ({
      cat,
      label: CATS[cat].short,
      color: CATS[cat].color,
      count,
      share: totalScans > 0 ? count / totalScans : 0,
    }));

  const stageCounts: Record<LifecycleStage, number> = {
    active: 0,
    practicing: 0,
    mastered: 0,
    graduated: 0,
  };
  const masteryRows: LearnMasteryRow[] = [];
  for (const m of Object.values(mastery)) {
    stageCounts[m.stage] += 1;
    if (m.attempts > 0) {
      masteryRows.push({
        cat: m.category,
        label: CATS[m.category].short,
        color: CATS[m.category].color,
        scorePct: Math.round(m.score * 100),
        stage: m.stage,
        attempts: m.attempts,
      });
    }
  }
  masteryRows.sort((a, b) => a.scorePct - b.scorePct || b.attempts - a.attempts);

  return {
    periodDays,
    totalScans,
    peakLabel: peak.total > 0 ? peak.label : "-",
    peakCount: peak.total,
    daily,
    axisMax,
    shares,
    masteryRows,
    stageCounts,
    graduatedOrMasteredCount: stageCounts.mastered + stageCounts.graduated,
  };
}

export type EvalThresholdKey = "0.5" | "0.6" | "0.7" | "0.8" | "0.9";

export interface EvalThresholdRow {
  key: EvalThresholdKey;
  label: string;
  precisionPct: number;
  alertCount: number;
}

export interface EvalChartModel {
  synthetic: boolean;
  totalVirtualUsers: number;
  rows: EvalThresholdRow[];
  active: EvalThresholdRow;
  stage2AucPct: number | null;
}

export function buildEvalThresholdModel(
  evalData: Record<string, unknown> | null,
  selectedKey: EvalThresholdKey
): EvalChartModel | null {
  if (!evalData || typeof evalData !== "object") return null;
  const alerts = evalData.alerts as
    | { precision_by_threshold?: Record<string, number>; count_by_threshold?: Record<string, number> }
    | undefined;
  if (!alerts?.precision_by_threshold || !alerts?.count_by_threshold) return null;

  const keys: EvalThresholdKey[] = ["0.5", "0.6", "0.7", "0.8", "0.9"];
  const rows: EvalThresholdRow[] = [];
  for (const k of keys) {
    const p = alerts.precision_by_threshold[k];
    const c = alerts.count_by_threshold[k];
    if (typeof p === "number" && typeof c === "number") {
      rows.push({
        key: k,
        label: `${Math.round(Number(k) * 100)}% 이상`,
        precisionPct: Math.round(p * 1000) / 10,
        alertCount: c,
      });
    }
  }
  if (!rows.length) return null;
  const active = rows.find((r) => r.key === selectedKey) ?? rows[rows.length - 1];

  const splitUsers = (evalData.split as { users?: Record<string, number> } | undefined)?.users;
  const totalVirtualUsers = splitUsers
    ? Object.values(splitUsers).reduce((s, v) => s + (typeof v === "number" ? v : 0), 0)
    : 900;
  const auc = (evalData.stage2_auc as { stage2_ranker?: number } | undefined)?.stage2_ranker;

  return {
    synthetic: evalData.synthetic !== false,
    totalVirtualUsers,
    rows,
    active,
    stage2AucPct: typeof auc === "number" ? Math.round(auc * 1000) / 10 : null,
  };
}

export interface NutriCompareRow {
  key: string;
  label: string;
  unit: string;
  baseVal: number;
  altVal: number;
  baseDvPct: number;
  altDvPct: number;
  diffVal: number;
  lowerIsBetter: boolean;
}

export interface NutriCompareModel {
  rows: NutriCompareRow[];
  axisMaxDv: number;
  takeaway: string;
}

const NUTRI_SPEC: Array<{ key: string; label: string; unit: string; dv: number; lowerIsBetter: boolean }> = [
  { key: "kcal", label: "열량", unit: "kcal", dv: 2000, lowerIsBetter: true },
  { key: "sodium_mg", label: "나트륨", unit: "mg", dv: 2000, lowerIsBetter: true },
  { key: "sugar_g", label: "당류", unit: "g", dv: 100, lowerIsBetter: true },
  { key: "sat_fat_g", label: "포화지방", unit: "g", dv: 15, lowerIsBetter: true },
  { key: "protein_g", label: "단백질", unit: "g", dv: 55, lowerIsBetter: false },
];

export function buildNutriCompareModel(selected: CatalogProduct, alt: CatalogProduct): NutriCompareModel {
  const rows: NutriCompareRow[] = [];
  for (const s of NUTRI_SPEC) {
    const bv = selected.nutrition[s.key];
    const av = alt.nutrition[s.key];
    if (typeof bv !== "number" || typeof av !== "number") continue;
    rows.push({
      key: s.key,
      label: s.label,
      unit: s.unit,
      baseVal: Math.round(bv * 10) / 10,
      altVal: Math.round(av * 10) / 10,
      baseDvPct: Math.round((bv / s.dv) * 1000) / 10,
      altDvPct: Math.round((av / s.dv) * 1000) / 10,
      diffVal: Math.round((av - bv) * 10) / 10,
      lowerIsBetter: s.lowerIsBetter,
    });
  }
  const maxDv = rows.reduce((m, r) => Math.max(m, r.baseDvPct, r.altDvPct), 0);
  const axisMaxDv = Math.max(20, Math.ceil(maxDv / 10) * 10);

  const gains: string[] = [];
  for (const r of rows) {
    if (r.lowerIsBetter && r.diffVal < -0.5) {
      gains.push(`${r.label} ${Math.abs(r.diffVal)}${r.unit} 적고`);
    } else if (!r.lowerIsBetter && r.diffVal > 0.5) {
      gains.push(`${r.label} ${r.diffVal}${r.unit} 많고`);
    }
  }
  const takeaway = gains.length
    ? `대체품이 선택한 제품보다 ${gains.slice(0, 2).join(", ").replace(/고$/, "아요.")}`
    : "두 제품의 주요 영양성분 구성이 비슷해요.";

  return { rows, axisMaxDv, takeaway };
}
