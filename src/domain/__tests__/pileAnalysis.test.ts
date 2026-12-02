import { describe, expect, it } from "vitest";
import {
  analyzePixelsForPile,
  boxIoU,
  computeImageQuality,
} from "../pileImageAnalysis";
import {
  buildBundleSortingPlan,
  getPartBreakdown,
  parseMultiItemQuery,
} from "../kb";

function makeCanvasRGBA(w: number, h: number, r: number, g: number, b: number): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    buf[i * 4] = r;
    buf[i * 4 + 1] = g;
    buf[i * 4 + 2] = b;
    buf[i * 4 + 3] = 255;
  }
  return buf;
}

function fillRect(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  x0: number,
  y0: number,
  rw: number,
  rh: number,
  r: number,
  g: number,
  b: number
) {
  for (let y = Math.max(0, y0); y < Math.min(h, y0 + rh); y++) {
    for (let x = Math.max(0, x0); x < Math.min(w, x0 + rw); x++) {
      const o = (y * w + x) * 4;
      buf[o] = r;
      buf[o + 1] = g;
      buf[o + 2] = b;
      buf[o + 3] = 255;
    }
  }
}

describe("pileImageAnalysis", () => {
  it("flags dark low-contrast photos as needing enhancement", () => {
    const dark = makeCanvasRGBA(80, 60, 18, 20, 22);
    const { quality } = computeImageQuality(dark, 80, 60);
    expect(quality.flags).toContain("too_dark");
    expect(quality.flags).toContain("low_contrast");
    expect(quality.needsEnhancement).toBe(true);
  });

  it("detects multiple separated items and red-sauce stain cues in a messy pile", () => {
    const w = 120;
    const h = 90;
    const buf = makeCanvasRGBA(w, h, 232, 224, 210); // beige floor

    // 1) Brown cardboard box (top-left)
    fillRect(buf, w, h, 8, 8, 36, 30, 175, 128, 74);
    // 2) Vivid purple snack bag (top-right)
    fillRect(buf, w, h, 74, 10, 34, 28, 110, 62, 172);
    // 3) Red-sauce stained container (bottom-center)
    fillRect(buf, w, h, 36, 52, 42, 28, 215, 58, 26);

    const res = analyzePixelsForPile(buf, w, h);
    expect(res.regions.length).toBeGreaterThanOrEqual(3);
    expect(res.clutterLevel).toBe("messy_pile");
    expect(res.regions.some((r) => r.cues.stainSuspected)).toBe(true);
    expect(res.regions.some((r) => r.cues.dominantTone === "cardboard")).toBe(true);
    expect(res.trace.length).toBeGreaterThanOrEqual(3);
  });

  it("detects shipping-label PII suspicion on high-contrast white strip with text-like transitions", () => {
    const w = 120;
    const h = 90;
    const buf = makeCanvasRGBA(w, h, 70, 65, 60); // dark table

    // White shipping label with alternating dark text columns/rows
    fillRect(buf, w, h, 24, 22, 64, 34, 248, 248, 248);
    for (let y = 26; y <= 50; y += 6) {
      for (let x = 28; x <= 82; x += 4) {
        fillRect(buf, w, h, x, y, 2, 3, 25, 25, 30);
      }
    }

    const res = analyzePixelsForPile(buf, w, h);
    expect(res.regions.some((r) => r.cues.piiSuspected)).toBe(true);
    expect(res.piiZones.length).toBeGreaterThanOrEqual(1);
  });

  it("splits a single huge merged pile blob into at least 2 candidate regions", () => {
    const w = 120;
    const h = 90;
    const buf = makeCanvasRGBA(w, h, 235, 235, 235);

    // Two touching dark/brown boxes forming one giant connected pile (>40% area)
    fillRect(buf, w, h, 10, 12, 50, 64, 165, 115, 65);
    fillRect(buf, w, h, 58, 12, 52, 64, 55, 75, 155);

    const res = analyzePixelsForPile(buf, w, h);
    expect(res.regions.length).toBeGreaterThanOrEqual(2);
  });

  it("adds non-overlapping barcode bounding boxes as extra regions", () => {
    const w = 100;
    const h = 80;
    const buf = makeCanvasRGBA(w, h, 230, 230, 230);
    fillRect(buf, w, h, 10, 10, 30, 30, 120, 80, 40);

    const res = analyzePixelsForPile(buf, w, h, [{ x: 0.65, y: 0.55, w: 0.22, h: 0.16 }]);
    expect(res.regions.some((r) => r.source === "barcode")).toBe(true);
    expect(boxIoU({ x: 0, y: 0, w: 0.5, h: 0.5 }, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 })).toBe(0);
  });
});

describe("multi-item KB, part breakdowns, and bundle sorting plan", () => {
  it("splits natural Korean multi-item queries cleanly", () => {
    expect(parseMultiItemQuery("투명 페트병, 커피 봉지, 치킨뼈")).toEqual([
      "투명 페트병",
      "커피 봉지",
      "치킨뼈",
    ]);
    expect(parseMultiItemQuery("우유팩이랑 뽁뽁이")).toEqual(["우유팩", "뽁뽁이"]);
    expect(parseMultiItemQuery("투명 페트병")).toEqual(["투명 페트병"]);
  });

  it("returns part-by-part decomposition for composite items", () => {
    const petParts = getPartBreakdown("투명 페트병", "pet");
    expect(petParts?.parts.map((p) => p.category)).toContain("vinyl");
    const boxParts = getPartBreakdown("골판지 택배상자", "paper");
    expect(boxParts?.parts.some((p) => p.category === "general")).toBe(true);
  });

  it("builds bin-grouped plan with contamination/composite shifts and prep order", () => {
    const plan = buildBundleSortingPlan([
      { id: "1", label: "투명 페트병", category: "pet" },
      { id: "2", label: "배달 용기", category: "plastic", contaminated: true },
      { id: "3", label: "보냉 상자", category: "paper", compositeLocked: true },
      { id: "4", label: "젤 아이스팩", category: "special" },
      { id: "5", label: "영역 #5", category: null, stainSuspected: true },
    ]);

    expect(plan.totalCount).toBe(5);
    expect(plan.assignedCount).toBe(4);
    expect(plan.unassignedItems).toHaveLength(1);
    const generalGroup = plan.groups.find((g) => g.category === "general");
    expect(generalGroup?.items).toHaveLength(2);
    expect(plan.exceptions.length).toBeGreaterThanOrEqual(3);
    expect(plan.prepOrder.length).toBe(3);
  });
});
