import type { RegionalRuleRecord } from "@/domain/kb";

export interface RegionalRulesBundle {
  source: string;
  portalModified: string;
  collectedAt: string;
  freshnessNote: string;
  singleHouseholdSource?: string;
  singleHouseholdRefDate?: string;
  count: number;
  regions: RegionalRuleRecord[];
}

let cachedPromise: Promise<RegionalRulesBundle> | null = null;

export function loadRegionalRules(): Promise<RegionalRulesBundle> {
  if (!cachedPromise) {
    const url = new URL("./data/regional_rules.json", window.location.href).href;
    cachedPromise = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`지역 규칙 파일 로드 실패 (${res.status})`);
        return res.json() as Promise<RegionalRulesBundle>;
      })
      .catch((err) => {
        cachedPromise = null;
        throw err;
      });
  }
  return cachedPromise;
}

export function findRegionalRule(
  bundle: RegionalRulesBundle | null,
  regionId: string | null
): RegionalRuleRecord | null {
  if (!bundle || !regionId) return null;
  return bundle.regions.find((r) => r.id === regionId) ?? null;
}
