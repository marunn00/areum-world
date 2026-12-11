import type { RegionalRuleRecord } from "./kb";

export type DropoffKind = "nephron" | "exchange" | "battery_lamp" | "clothes" | "icepack";

export interface DropoffPoint {
  id: string;
  name: string;
  kind: DropoffKind;
  address: string;
  hours: string;
  rewardText: string;
  walkMin: number;
  /** Local cadastral meters relative to home lot (roughly -48m .. +48m) */
  dx: number;
  dz: number;
  lat: number;
  lon: number;
  source: "local" | "osm";
}

export type HousingPresetId = "villa" | "officetel" | "apt";

export interface CadastralBuilding {
  id: string;
  label: string;
  role: "home" | "neighbor" | "civic" | "commercial";
  /** Center position in meters inside the 120m×120m neighborhood cadastral tile */
  x: number;
  z: number;
  /** Building footprint in meters */
  w: number;
  d: number;
  /** Simplified building height in meters */
  heightM: number;
  floors: number;
  lotAreaM2: number;
  /** Optional subtle L-cut notch for realistic Korean cadastral massing */
  lShaped?: boolean;
}

export interface RegionSpatialData {
  regionId: string;
  label: string;
  lat: number;
  lon: number;
  /** Normalized coordinates on the 3D Korea map: x in [-1.5, 1.5], z in [-2.2, 2.2] */
  koreaMapX: number;
  koreaMapZ: number;
  cadastralZone: string;
  dropoffs: DropoffPoint[];
}

export interface DropoffBundleJson {
  version: string;
  source: string;
  updatedAt: string;
  sidoCenters: Record<string, [number, number]>;
  regionProfiles: Record<
    string,
    {
      lat: number;
      lon: number;
      cadastralZone: string;
      dropoffs: Array<Omit<DropoffPoint, "source">>;
    }
  >;
}

export const DROPOFF_KIND_META: Record<DropoffKind, { label: string; short: string; color: string }> = {
  nephron: { label: "AI 무인회수기 (네프론)", short: "무인회수기", color: "#0d9488" },
  exchange: { label: "주민센터 보상 교환소", short: "보상교환", color: "#d97706" },
  battery_lamp: { label: "폐건전지·형광등함", short: "건전지·등", color: "#2563eb" },
  clothes: { label: "의류·헌옷 수거함", short: "의류함", color: "#7c3aed" },
  icepack: { label: "아이스팩·제로웨이스트", short: "아이스팩", color: "#059669" },
};

export const HOUSING_PRESETS: Record<
  HousingPresetId,
  { label: string; homeFloors: number; homeHeightM: number; lotAreaM2: number; desc: string }
> = {
  villa: {
    label: "원룸·빌라 (5F)",
    homeFloors: 5,
    homeHeightM: 16,
    lotAreaM2: 245,
    desc: "1인가구 밀집 저층 필지 · 문전수거/거점수거 중심",
  },
  officetel: {
    label: "오피스텔 (10F)",
    homeFloors: 10,
    homeHeightM: 32,
    lotAreaM2: 480,
    desc: "중층 주상복합 필지 · 1층 분리수거실 운영",
  },
  apt: {
    label: "아파트 동 (15F)",
    homeFloors: 15,
    homeHeightM: 46,
    lotAreaM2: 820,
    desc: "단지형 고층 필지 · 요일별 재활용 집하장 운영",
  },
};

const FALLBACK_SIDO_CENTERS: Record<string, [number, number]> = {
  서울특별시: [37.5665, 126.978],
  경기도: [37.2636, 127.0286],
  인천광역시: [37.4563, 126.7052],
  부산광역시: [35.1796, 129.0756],
  대구광역시: [35.8714, 128.6014],
  대전광역시: [36.3504, 127.3845],
  광주광역시: [35.1595, 126.8526],
  울산광역시: [35.5384, 129.3114],
  세종특별자치시: [36.4801, 127.289],
  강원특별자치도: [37.8813, 127.7298],
  강원도: [37.8813, 127.7298],
  충청북도: [36.6424, 127.489],
  충청남도: [36.6588, 126.6728],
  전북특별자치도: [35.8242, 127.148],
  전라북도: [35.8242, 127.148],
  전라남도: [34.8161, 126.4629],
  경상북도: [36.576, 128.5056],
  경상남도: [35.2279, 128.6811],
  제주특별자치도: [33.4996, 126.5312],
};

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 10000;
}

/** Projects Korean lat/lon into 3D peninsula local coordinates matching cadastralMap3D.ts */
export function latLonToKoreaMap(lat: number, lon: number): { x: number; z: number } {
  // Korea bounds approx: lat 33.1..38.6, lon 125.9..129.6
  const x = ((lon - 127.75) / 1.85) * 1.35;
  const z = ((36.05 - lat) / 2.65) * 2.15;
  return {
    x: Math.max(-1.6, Math.min(1.6, x)),
    z: Math.max(-2.3, Math.min(2.3, z)),
  };
}

let cachedBundle: DropoffBundleJson | null = null;

export async function loadDropoffBundle(): Promise<DropoffBundleJson | null> {
  if (cachedBundle) return cachedBundle;
  try {
    const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "/";
    const res = await fetch(`${base}data/recycling_dropoffs.json`);
    if (!res.ok) return null;
    const data = (await res.json()) as DropoffBundleJson;
    cachedBundle = data;
    return data;
  } catch {
    return null;
  }
}

export function resolveRegionSpatialData(
  rule: RegionalRuleRecord | null,
  bundle: DropoffBundleJson | null
): RegionSpatialData {
  const regionId = rule?.id ?? "서울특별시 관악구";
  const label = rule ? `${rule.sido} ${rule.sigungu}` : "서울특별시 관악구 (예시)";
  const profile = bundle?.regionProfiles[regionId];

  if (profile) {
    const mp = latLonToKoreaMap(profile.lat, profile.lon);
    return {
      regionId,
      label,
      lat: profile.lat,
      lon: profile.lon,
      koreaMapX: mp.x,
      koreaMapZ: mp.z,
      cadastralZone: profile.cadastralZone,
      dropoffs: profile.dropoffs.map((d) => ({ ...d, source: "local" })),
    };
  }

  // Deterministic synthesis for any of the 198 sigungus using sido center + hash offset
  const sido = rule?.sido ?? "서울특별시";
  const sigungu = rule?.sigungu ?? "관악구";
  const centers = bundle?.sidoCenters ?? FALLBACK_SIDO_CENTERS;
  const [baseLat, baseLon] = centers[sido] ?? [37.5665, 126.978];
  const s = hashSeed(regionId);
  const dLat = (((s % 97) / 97) - 0.5) * 0.22;
  const dLon = ((((Math.floor(s / 97)) % 97) / 97) - 0.5) * 0.26;
  const lat = Number((baseLat + dLat).toFixed(4));
  const lon = Number((baseLon + dLon).toFixed(4));
  const mp = latLonToKoreaMap(lat, lon);

  const synthDropoffs: DropoffPoint[] = [
    {
      id: `${regionId}_nephron`,
      name: `${sigungu} 청사·공원 투명페트 무인회수기`,
      kind: "nephron",
      address: `${sido} ${sigungu} 중심 거점`,
      hours: "24시간 (지자체 운영 기준)",
      rewardText: "투명페트·캔 개당 10원 포인트 적립",
      walkMin: 4 + (s % 4),
      dx: 24,
      dz: -20,
      lat: Number((lat + 0.0022).toFixed(5)),
      lon: Number((lon + 0.0028).toFixed(5)),
      source: "local",
    },
    {
      id: `${regionId}_exchange`,
      name: `${sigungu} 행정복지센터 종이팩·건전지 교환소`,
      kind: "exchange",
      address: `${sido} ${sigungu} 인근 주민센터`,
      hours: "평일 09:00~18:00",
      rewardText: "종이팩 1kg → 휴지 / 폐건전지 10개 → 새 건전지",
      walkMin: 5 + (s % 3),
      dx: -28,
      dz: 18,
      lat: Number((lat - 0.0018).toFixed(5)),
      lon: Number((lon - 0.0024).toFixed(5)),
      source: "local",
    },
    {
      id: `${regionId}_battery`,
      name: `${sigungu} 스마트 폐건전지·폐형광등 수거함`,
      kind: "battery_lamp",
      address: `${sido} ${sigungu} 생활권 수거함`,
      hours: "상시",
      rewardText: "폐건전지·폐형광등 안전 분리 배출",
      walkMin: 3,
      dx: 16,
      dz: 24,
      lat: Number((lat + 0.0011).toFixed(5)),
      lon: Number((lon - 0.0015).toFixed(5)),
      source: "local",
    },
    {
      id: `${regionId}_clothes`,
      name: `${sigungu} 의류·아이스팩 동네 거점`,
      kind: "clothes",
      address: `${sido} ${sigungu} 주거단지 입구`,
      hours: "상시",
      rewardText: "헌옷·신발·세척 아이스팩 무료 수거",
      walkMin: 2 + (s % 3),
      dx: -20,
      dz: -24,
      lat: Number((lat - 0.0014).toFixed(5)),
      lon: Number((lon + 0.0019).toFixed(5)),
      source: "local",
    },
  ];

  return {
    regionId,
    label,
    lat,
    lon,
    koreaMapX: mp.x,
    koreaMapZ: mp.z,
    cadastralZone: `${sigungu} 표준 주거 필지 블록`,
    dropoffs: synthDropoffs,
  };
}

/**
 * Generates simplified Korean cadastral block 3D buildings (120m × 120m parcel grid)
 * deterministically from the selected sigungu + housing preset.
 */
export function buildCadastralBuildings(
  regionId: string,
  presetId: HousingPresetId
): CadastralBuilding[] {
  const s = hashSeed(regionId);
  const preset = HOUSING_PRESETS[presetId];
  const jitter = (idx: number, span: number) => (((s + idx * 37) % 100) / 100 - 0.5) * span;

  const buildings: CadastralBuilding[] = [
    // Center Parcel: Home Building
    {
      id: "home_lot",
      label: `우리 집 · ${preset.homeFloors}F (${preset.homeHeightM}m)`,
      role: "home",
      x: 0,
      z: 0,
      w: presetId === "apt" ? 22 : presetId === "officetel" ? 17 : 14,
      d: presetId === "apt" ? 13 : presetId === "officetel" ? 15 : 13,
      heightM: preset.homeHeightM,
      floors: preset.homeFloors,
      lotAreaM2: preset.lotAreaM2,
      lShaped: presetId === "villa",
    },
    // Surrounding cadastral parcels (simplified footprints & realistic Korean floor heights)
    {
      id: "parcel_nw",
      label: "북서측 다세대 필지",
      role: "neighbor",
      x: -26,
      z: -22,
      w: 15,
      d: 14,
      heightM: Math.round(12 + Math.abs(jitter(1, 10))),
      floors: Math.round(4 + Math.abs(jitter(1, 3))),
      lotAreaM2: 260,
      lShaped: true,
    },
    {
      id: "parcel_n",
      label: "북측 근린생활 필지",
      role: "commercial",
      x: 4,
      z: -27,
      w: 18,
      d: 12,
      heightM: Math.round(18 + Math.abs(jitter(2, 14))),
      floors: Math.round(6 + Math.abs(jitter(2, 4))),
      lotAreaM2: 340,
    },
    {
      id: "parcel_ne",
      label: "북동측 주상복합 필지",
      role: "commercial",
      x: 29,
      z: -21,
      w: 16,
      d: 16,
      heightM: Math.round((presetId === "apt" ? 38 : 26) + jitter(3, 8)),
      floors: presetId === "apt" ? 12 : 8,
      lotAreaM2: 410,
    },
    {
      id: "parcel_w",
      label: "서측 주민센터·공공 필지",
      role: "civic",
      x: -31,
      z: 6,
      w: 17,
      d: 18,
      heightM: 15,
      floors: 4,
      lotAreaM2: 490,
      lShaped: true,
    },
    {
      id: "parcel_e",
      label: "동측 아파트·오피스텔 필지",
      role: "neighbor",
      x: 31,
      z: 8,
      w: 18,
      d: 15,
      heightM: Math.round((presetId === "villa" ? 24 : 42) + jitter(4, 10)),
      floors: presetId === "villa" ? 8 : 14,
      lotAreaM2: 560,
    },
    {
      id: "parcel_sw",
      label: "남서측 저층 주거 필지",
      role: "neighbor",
      x: -24,
      z: 30,
      w: 14,
      d: 12,
      heightM: Math.round(10 + Math.abs(jitter(5, 6))),
      floors: 3,
      lotAreaM2: 210,
    },
    {
      id: "parcel_s",
      label: "남측 상가·편의점 필지",
      role: "commercial",
      x: 3,
      z: 28,
      w: 16,
      d: 11,
      heightM: Math.round(14 + Math.abs(jitter(6, 8))),
      floors: 4,
      lotAreaM2: 290,
    },
    {
      id: "parcel_se",
      label: "남동측 주거 필지",
      role: "neighbor",
      x: 27,
      z: 31,
      w: 15,
      d: 13,
      heightM: Math.round(20 + Math.abs(jitter(7, 12))),
      floors: 7,
      lotAreaM2: 330,
    },
  ];

  return buildings;
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function classifyOsmTags(tags: Record<string, string> | undefined): DropoffKind {
  if (!tags) return "battery_lamp";
  if (tags["recycling:clothes"] === "yes" || tags["recycling:shoes"] === "yes") return "clothes";
  if (tags["recycling:batteries"] === "yes" || tags["recycling:electrical_appliances"] === "yes") return "battery_lamp";
  if (tags["recycling:plastic_bottles"] === "yes" || tags["recycling:cans"] === "yes") return "nephron";
  return "exchange";
}

/**
 * Optional live OpenStreetMap Overpass API fetcher (free, no API key).
 * Falls back cleanly to null when offline or timed out.
 */
export async function fetchLiveOsmDropoffs(
  centerLat: number,
  centerLon: number,
  radiusMeters = 1500
): Promise<DropoffPoint[]> {
  const query = `[out:json][timeout:6];(node["amenity"="recycling"](around:${radiusMeters},${centerLat},${centerLon}););out body 12;`;
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 6500);
  try {
    const res = await fetch("https://overpass-api.de/api/interpreter", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body: `data=${encodeURIComponent(query)}`,
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`OSM Overpass ${res.status}`);
    const json = (await res.json()) as {
      elements?: Array<{ id: number; lat: number; lon: number; tags?: Record<string, string> }>;
    };
    const items = json.elements ?? [];
    return items.slice(0, 6).map((el, idx) => {
      const distM = haversineMeters(centerLat, centerLon, el.lat, el.lon);
      const walkMin = Math.max(1, Math.round(distM / 75));
      const kind = classifyOsmTags(el.tags);
      // Map relative offset into local ±42m cadastral visual bounds
      const rawDx = (el.lon - centerLon) * 88000;
      const rawDz = -(el.lat - centerLat) * 111000;
      const scale = Math.max(1, Math.hypot(rawDx, rawDz) / 40);
      return {
        id: `osm_${el.id}`,
        name: el.tags?.name || el.tags?.["name:ko"] || `OSM 재활용 수거함 #${idx + 1}`,
        kind,
        address: el.tags?.["addr:full"] || el.tags?.["addr:street"] || `반경 ${Math.round(distM)}m 이내 (OpenStreetMap)`,
        hours: el.tags?.opening_hours || "상시 (현장 확인)",
        rewardText: "OpenStreetMap 실시간 공공 위치",
        walkMin,
        dx: Math.round(rawDx / scale),
        dz: Math.round(rawDz / scale),
        lat: el.lat,
        lon: el.lon,
        source: "osm",
      };
    });
  } finally {
    window.clearTimeout(timer);
  }
}

export function estimateMonthlyEcoReward(petPerWeek: number, cartonsPerMonth: number): {
  monthlyPointsWon: number;
  toiletPaperRolls: number;
  co2SavedKg: number;
} {
  const monthlyPets = Math.max(0, petPerWeek) * 4;
  const monthlyPointsWon = monthlyPets * 10;
  const toiletPaperRolls = Math.floor((Math.max(0, cartonsPerMonth) * 35) / 1000);
  const co2SavedKg = Number((monthlyPets * 0.045 + Math.max(0, cartonsPerMonth) * 0.06).toFixed(2));
  return { monthlyPointsWon, toiletPaperRolls, co2SavedKg };
}
