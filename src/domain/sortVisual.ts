import type { CategoryId } from "./schemas";

export type ModelKey = "pet" | "can" | "glass" | "carton" | "box" | "tray" | "vinyl" | "styro";
export type StepVisual = number | "bin";

// 각 단계가 끝난 뒤의 모습(3D 상태 번호), "bin"은 수거함에 넣는 장면.
const MODELS: Record<ModelKey, { label: string; plan: StepVisual[] }> = {
  pet: { label: "500 mL 투명 페트병", plan: [0, 1, 2, "bin"] },
  can: { label: "355 mL 알루미늄 캔", plan: [0, 1, "bin"] },
  glass: { label: "360 mL 초록 유리병", plan: [1, "bin"] },
  carton: { label: "1 L 우유팩", plan: [0, 1, "bin"] },
  box: { label: "골판지 택배상자", plan: [1, 2, "bin"] },
  tray: { label: "배달 플라스틱 용기", plan: [0, 1, "bin"] },
  vinyl: { label: "과자 봉지", plan: [0, 1, "bin"] },
  styro: { label: "스티로폼 상자", plan: [1, 2, "bin"] },
};

const BY_WORD: Array<[RegExp, ModelKey]> = [
  [/페트/, "pet"],
  [/캔|통조림/, "can"],
  [/유리병|소주병|맥주병|와인병/, "glass"],
  [/우유팩|종이팩|두유팩|멸균팩/, "carton"],
  [/보냉/, "styro"],
  [/택배\s?상자|골판지|박스/, "box"],
  [/배달|플라스틱 용기|도시락|컵라면/, "tray"],
  [/스티로폼/, "styro"],
  [/비닐|봉지|에어캡|뽁뽁이/, "vinyl"],
];

const BY_CAT: Partial<Record<CategoryId, ModelKey>> = {
  pet: "pet",
  can: "can",
  glass: "glass",
  carton: "carton",
  paper: "box",
  plastic: "tray",
  vinyl: "vinyl",
  styro: "styro",
};

export const BIN_ART: CategoryId[] = ["pet", "plastic", "can", "glass", "paper", "carton", "vinyl", "styro", "general"];

export interface SortVisual {
  model: ModelKey | null;
  label: string;
  frames: StepVisual[];
  bin: CategoryId | null;
}

const MODEL_BIN: Record<ModelKey, CategoryId> = {
  pet: "pet",
  can: "can",
  glass: "glass",
  carton: "carton",
  box: "paper",
  tray: "plastic",
  vinyl: "vinyl",
  styro: "styro",
};

export function resolveSortVisual(item: string, cat: CategoryId | null, stepCount: number): SortVisual {
  const byWord = BY_WORD.find(([re]) => re.test(item))?.[1] ?? null;
  // 보냉상자처럼 이름은 상자여도 일반쓰레기로 가는 품목은 모형 대신 수거함만 보여 준다.
  const model = cat === "general" || cat === "special" || cat === "food" || cat === "bulky" ? null : byWord ?? (cat ? BY_CAT[cat] ?? null : null);
  const bin = cat && BIN_ART.includes(cat) ? cat : model ? MODEL_BIN[model] : null;
  if (!model) return { model: null, label: "", frames: [], bin };
  const plan = MODELS[model].plan;
  const frames = Array.from({ length: stepCount }, (_, i) => plan[Math.min(i, plan.length - 1)]);
  return { model, label: MODELS[model].label, frames, bin };
}
