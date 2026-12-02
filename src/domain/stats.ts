import type { CategoryId } from "./schemas";
import type { MaterializedScan } from "./feedbackLoop";
import { dayKey } from "./feedbackLoop";
import { CATS } from "./kb";

export function sum(a: number[]): number {
  return a.reduce((x, y) => x + y, 0);
}
export function mean(a: number[]): number | null {
  return a.length ? sum(a) / a.length : null;
}
export function median(a: number[]): number | null {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
export function std(a: number[]): number | null {
  if (a.length < 2) return null;
  const m = mean(a)!;
  return Math.sqrt(sum(a.map((x) => (x - m) ** 2)) / (a.length - 1));
}
export function wilson95(k: number, n: number, z = 1.96): [number | null, number | null] {
  if (!n) return [null, null];
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const w = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - w) / d), Math.min(1, (c + w) / d)];
}

export interface CategoryShare {
  cat: CategoryId;
  count: number;
  share: number;
  lo: number;
  hi: number;
}

export function computeCategoryShares(scans: MaterializedScan[]): CategoryShare[] {
  const valid = scans.filter((s) => s.finalCategory != null);
  const n = valid.length;
  if (!n) return [];
  return (Object.keys(CATS) as CategoryId[])
    .map((cat) => {
      const count = valid.filter((s) => s.finalCategory === cat).length;
      const [lo, hi] = wilson95(count, n);
      return { cat, count, share: count / n, lo: lo ?? 0, hi: hi ?? 0 };
    })
    .filter((o) => o.count > 0)
    .sort((a, b) => b.count - a.count);
}

export function computeLast14Days(scans: MaterializedScan[], nowTs = Date.now()) {
  const days: Array<{ key: string; label: string; counts: Record<CategoryId, number>; total: number }> = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(nowTs);
    d.setDate(d.getDate() - i);
    const key = dayKey(d.getTime());
    const counts = {} as Record<CategoryId, number>;
    (Object.keys(CATS) as CategoryId[]).forEach((c) => {
      counts[c] = 0;
    });
    for (const s of scans) {
      if (dayKey(s.ts) === key && s.finalCategory) counts[s.finalCategory]++;
    }
    days.push({ key, label: String(d.getDate()), counts, total: sum(Object.values(counts)) });
  }
  return days;
}

export function computeECE(scans: MaterializedScan[]): { ece: number | null; bins: Array<{ range: string; n: number; avgConf: number; acc: number }> } {
  const labeled = scans.filter((s) => s.status !== "unconfirmed" && s.predictedCategory != null && s.confidence > 0);
  if (!labeled.length) return { ece: null, bins: [] };
  const edges = [0, 0.4, 0.6, 0.8, 1.01];
  const bins: Array<{ range: string; n: number; avgConf: number; acc: number }> = [];
  let weightedErr = 0;
  for (let i = 0; i < edges.length - 1; i++) {
    const lo = edges[i];
    const hi = edges[i + 1];
    const sub = labeled.filter((s) => s.confidence >= lo && s.confidence < hi);
    if (!sub.length) continue;
    const avgConf = mean(sub.map((s) => s.confidence))!;
    const acc = sub.filter((s) => s.finalCategory === s.predictedCategory).length / sub.length;
    weightedErr += (sub.length / labeled.length) * Math.abs(acc - avgConf);
    bins.push({ range: `${Math.round(lo * 100)}~${Math.min(100, Math.round(hi * 100))}%`, n: sub.length, avgConf, acc });
  }
  return { ece: weightedErr, bins };
}
