import type { CategoryId } from "./schemas";
import { computeGaussianRecognition, type GaussianRecognitionReport } from "./gaussianVision";

/** 정규화 좌표 [0..1] 바운딩 박스 */
export interface NormalizedBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type QualityFlag = "too_dark" | "too_bright" | "low_contrast" | "blurry";

export interface ImageQualityMetrics {
  brightness: number; // 0..100
  contrast: number;   // 0..100 (P95 - P5)
  sharpness: number;  // 0..100 (정규화 Laplacian 분산)
  flags: QualityFlag[];
  needsEnhancement: boolean;
  summary: string;
}

export interface RegionVisualCues {
  dominantTone: "cardboard" | "white_foam" | "metallic" | "clear_gloss" | "vivid_pack" | "dark_mixed";
  surfaceTags: string[];
  stainRatio: number;
  stainSuspected: boolean;
  piiSuspected: boolean;
  edgeDensity: number;
  /** 색·질감 기반 참고 빠른 선택지 (AI 확신도가 아닌 참고 후보) */
  quickHintCats: CategoryId[];
  /** 3단계 공간·특징 가우스 벡터 인식 리포트 */
  gaussian: GaussianRecognitionReport;
}

export interface DetectedRegionProposal {
  id: string;
  index: number;
  box: NormalizedBox;
  areaRatio: number;
  overlapsWith: string[];
  cues: RegionVisualCues;
  source: "auto" | "barcode" | "user";
}

export interface PipelineStepTrace {
  step: string;
  detail: string;
  ms: number;
}

export interface PilePixelAnalysis {
  analysisWidth: number;
  analysisHeight: number;
  quality: ImageQualityMetrics;
  clutterLevel: "single" | "multi" | "messy_pile";
  overlapPairCount: number;
  regions: DetectedRegionProposal[];
  piiZones: NormalizedBox[];
  trace: PipelineStepTrace[];
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function boxIoU(a: NormalizedBox, b: NormalizedBox): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const iw = Math.max(0, x2 - x1);
  const ih = Math.max(0, y2 - y1);
  const inter = iw * ih;
  if (inter <= 0) return 0;
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

function medianOf(nums: number[]): number {
  if (!nums.length) return 128;
  const s = [...nums].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/**
 * 1) 화질·조명·흐림 진단 (Rec.709 휘도, 5~95백분위 대비, Laplacian 선명도)
 */
export function computeImageQuality(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): { quality: ImageQualityMetrics; lum: Float32Array } {
  const n = width * height;
  const lum = new Float32Array(n);
  const hist = new Uint32Array(256);
  let sum = 0;

  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const y = 0.2126 * rgba[o] + 0.7152 * rgba[o + 1] + 0.0722 * rgba[o + 2];
    lum[i] = y;
    sum += y;
    hist[Math.min(255, Math.max(0, Math.round(y)))]++;
  }

  const meanY = n > 0 ? sum / n : 128;
  const brightness = Math.round((meanY / 255) * 100);

  let p5 = 0;
  let p95 = 255;
  let acc = 0;
  const t5 = n * 0.05;
  const t95 = n * 0.95;
  let found5 = false;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (!found5 && acc >= t5) {
      p5 = v;
      found5 = true;
    }
    if (acc >= t95) {
      p95 = v;
      break;
    }
  }
  const contrast = Math.round(((p95 - p5) / 255) * 100);

  // Laplacian 분산 기반 선명도
  let lapSum = 0;
  let lapSq = 0;
  let lapCount = 0;
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      const lap =
        lum[idx - width] + lum[idx + width] + lum[idx - 1] + lum[idx + 1] - 4 * lum[idx];
      lapSum += lap;
      lapSq += lap * lap;
      lapCount++;
    }
  }
  const lapMean = lapCount > 0 ? lapSum / lapCount : 0;
  const lapVar = lapCount > 0 ? Math.max(0, lapSq / lapCount - lapMean * lapMean) : 0;
  // 일반적인 모바일 사진 기준 0..2500 분산을 0..100으로 정규화
  const sharpness = Math.min(100, Math.round((Math.sqrt(lapVar) / 42) * 100));

  const flags: QualityFlag[] = [];
  if (brightness < 26) flags.push("too_dark");
  if (brightness > 88) flags.push("too_bright");
  if (contrast < 22) flags.push("low_contrast");
  if (sharpness < 14) flags.push("blurry");

  const needsEnhancement = flags.includes("too_dark") || flags.includes("low_contrast");
  let summary = "조명·선명도 양호";
  if (flags.includes("too_dark")) summary = "어두운 사진 · 대비 보정 권장";
  else if (flags.includes("too_bright")) summary = "빛 반사가 강해요 · 마크 확인 권장";
  else if (flags.includes("blurry")) summary = "약간 흐려요 · 영역을 눌러 직접 확인해 주세요";
  else if (flags.includes("low_contrast")) summary = "대비가 낮아 물체 경계를 보강했어요";

  return {
    quality: { brightness, contrast, sharpness, flags, needsEnhancement, summary },
    lum,
  };
}

/**
 * 영역 내부의 결정론적 시각 단서 분석 (AI 추정이 아닌 픽셀 관측 참고값)
 */
export function analyzeRegionCues(
  rgba: Uint8ClampedArray,
  lum: Float32Array,
  edgeMag: Float32Array,
  width: number,
  height: number,
  box: NormalizedBox
): RegionVisualCues {
  const x0 = Math.max(0, Math.floor(box.x * width));
  const y0 = Math.max(0, Math.floor(box.y * height));
  const x1 = Math.min(width - 1, Math.ceil((box.x + box.w) * width));
  const y1 = Math.min(height - 1, Math.ceil((box.y + box.h) * height));

  let count = 0;
  let stainCount = 0;
  let brownCount = 0;
  let whiteCount = 0;
  let pureWhiteCount = 0;
  let metalCount = 0;
  let highlightCount = 0;
  let vividCount = 0;
  let darkCount = 0;
  let edgeStrong = 0;
  let horizTextTransitions = 0;

  const padInX = Math.max(2, Math.floor((x1 - x0) * 0.14));
  const padInY = Math.max(2, Math.floor((y1 - y0) * 0.14));

  for (let y = y0; y <= y1; y++) {
    const row = y * width;
    for (let x = x0; x <= x1; x++) {
      const i = row + x;
      const o = i * 4;
      const r = rgba[o];
      const g = rgba[o + 1];
      const b = rgba[o + 2];
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      const yVal = lum[i];

      count++;
      // 빨간 양념·기름 착색 단서 (갈색 골판지와 구분되도록 붉은 비율·채도 조건 강화)
      if (r >= 125 && r - g >= 60 && r - b >= 75 && r >= g * 1.55) stainCount++;
      // 골판지·크라프트 갈색 톤
      if (r >= 115 && r <= 220 && g >= 85 && g <= 185 && b >= 45 && b <= 135 && r > g && g > b && r - b >= 30 && r - b <= 105) {
        brownCount++;
      }
      // 흰색/발포 톤 (스티로폼·종이컵·흰 송장)
      if (yVal >= 210 && sat <= 0.14) whiteCount++;
      // 순백색 라벨 용지 (박스 내부에서만 집계해 밝은 바닥 테두리 배제)
      const inInterior = x >= x0 + padInX && x <= x1 - padInX && y >= y0 + padInY && y <= y1 - padInY;
      if (inInterior && yVal >= 232 && sat <= 0.08) pureWhiteCount++;
      // 금속·회색 무채색 톤 + 중간 이상 광택
      if (sat <= 0.14 && yVal >= 100 && yVal < 210) metalCount++;
      // 투명·반사 하이라이트
      if (yVal >= 232 && sat <= 0.18) highlightCount++;
      // 선명한 인쇄 포장재 (과자·비닐·라벨)
      if (sat >= 0.42 && yVal >= 55) vividCount++;
      if (yVal < 60) darkCount++;

      if (edgeMag[i] > 28) edgeStrong++;
      // 영역 내부의 순백 종이(>=220) 위 고대비 무채색 글자·바코드 전환만 집계
      if (inInterior && sat <= 0.14) {
        const horizHit =
          Math.max(yVal, lum[i - 1]) >= 220 && Math.abs(yVal - lum[i - 1]) >= 60;
        const vertHit =
          Math.max(yVal, lum[i - width]) >= 220 && Math.abs(yVal - lum[i - width]) >= 60;
        if (horizHit || vertHit) horizTextTransitions++;
      }
    }
  }

  const denom = Math.max(1, count);
  const stainRatio = stainCount / denom;
  const brownRatio = brownCount / denom;
  const whiteRatio = whiteCount / denom;
  const pureWhiteRatio = pureWhiteCount / denom;
  const metalRatio = metalCount / denom;
  const highlightRatio = highlightCount / denom;
  const vividRatio = vividCount / denom;
  const darkRatio = darkCount / denom;
  const edgeDensity = edgeStrong / denom;
  const textTransitionRatio = horizTextTransitions / denom;
  const aspect = box.h > 0 ? box.w / box.h : 1;

  const stainSuspected = stainRatio >= 0.13;
  // 송장/라벨 의심: 박스 내부에 순백 라벨 용지가 존재하고 내부 고대비 무채색 글자 전환이 뚜렷한 경우
  const piiSuspected =
    pureWhiteRatio >= 0.06 &&
    textTransitionRatio >= 0.025 &&
    aspect >= 0.6 &&
    aspect <= 5.0 &&
    box.w * box.h <= 0.55;

  let dominantTone: RegionVisualCues["dominantTone"] = "dark_mixed";
  let quickHintCats: CategoryId[] = ["plastic", "vinyl", "general"];
  const surfaceTags: string[] = [];

  if (brownRatio >= 0.28) {
    dominantTone = "cardboard";
    surfaceTags.push("골판지·종이 톤");
    quickHintCats = ["paper", "general", "carton"];
  } else if (whiteRatio >= 0.45 && edgeDensity < 0.28) {
    dominantTone = "white_foam";
    surfaceTags.push("흰색·발포/팩 톤");
    quickHintCats = ["styro", "carton", "plastic"];
  } else if (metalRatio >= 0.34 && highlightRatio >= 0.04) {
    dominantTone = "metallic";
    surfaceTags.push("금속·광택 톤");
    quickHintCats = ["can", "vinyl", "glass"];
  } else if (highlightRatio >= 0.08 && edgeDensity >= 0.16 && vividRatio < 0.25) {
    dominantTone = "clear_gloss";
    surfaceTags.push("투명·반사 광택");
    quickHintCats = ["pet", "glass", "vinyl"];
  } else if (vividRatio >= 0.26) {
    dominantTone = "vivid_pack";
    surfaceTags.push("인쇄 포장재 톤");
    quickHintCats = ["vinyl", "plastic", "carton"];
  } else if (darkRatio >= 0.38) {
    dominantTone = "dark_mixed";
    surfaceTags.push("어두운·복합 톤");
    quickHintCats = ["general", "plastic", "vinyl"];
  } else {
    surfaceTags.push("혼합 재질 톤");
    quickHintCats = ["plastic", "vinyl", "paper"];
  }

  if (stainSuspected) {
    surfaceTags.push("빨간 양념·기름 얼룩 의심");
    quickHintCats = (["general", ...quickHintCats.filter((c) => c !== "general")] as CategoryId[]).slice(0, 3);
  }
  if (piiSuspected) {
    surfaceTags.push("송장·라벨 글자 의심");
  }
  if (edgeDensity >= 0.32) {
    surfaceTags.push("구겨짐·복잡한 경계");
  }

  const gaussian = computeGaussianRecognition(rgba, lum, edgeMag, width, height, box, {
    stainRatio,
    edgeDensity,
    piiSuspected,
  });

  // Merge Gaussian top candidates ahead of heuristic hints for higher recognition accuracy
  const mergedHints: CategoryId[] = [];
  for (const cand of gaussian.candidates) {
    if (!mergedHints.includes(cand.category)) mergedHints.push(cand.category);
  }
  for (const h of quickHintCats) {
    if (!mergedHints.includes(h)) mergedHints.push(h);
  }

  return {
    dominantTone,
    surfaceTags,
    stainRatio: Number(stainRatio.toFixed(3)),
    stainSuspected,
    piiSuspected,
    edgeDensity: Number(edgeDensity.toFixed(3)),
    quickHintCats: mergedHints.slice(0, 3),
    gaussian,
  };
}

interface RawBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  pixels: number;
}

/**
 * 뭉쳐 있는 큰 연결 성분을 내부 밝기·경계 골짜기를 따라 2개 이상의 하위 영역으로 분할한다.
 */
function splitMergedPileBox(
  box: RawBox,
  mask: Uint8Array,
  edgeMag: Float32Array,
  width: number,
  height: number
): RawBox[] {
  const bw = box.maxX - box.minX + 1;
  const bh = box.maxY - box.minY + 1;
  const areaRatio = (bw * bh) / (width * height);
  // 화면의 32% 이상을 차지하고 가로/세로가 충분히 넓으면 겹친 묶음으로 보고 분할 탐색
  if (areaRatio < 0.32 || (bw < width * 0.45 && bh < height * 0.45)) {
    return [box];
  }

  const splitHorizontal = bw >= bh;
  if (splitHorizontal && bw >= 24) {
    const colScores = new Float32Array(bw);
    for (let x = 0; x < bw; x++) {
      let fg = 0;
      let seamEdge = 0;
      for (let y = box.minY; y <= box.maxY; y++) {
        const idx = y * width + (box.minX + x);
        if (mask[idx]) fg++;
        seamEdge += edgeMag[idx];
      }
      // 전경이 적거나(빈틈) 경계가 뚜렷한(물체 맞닿음) 열을 분할 후보로 평가
      colScores[x] = fg / bh - (seamEdge / (bh * 255)) * 0.55;
    }
    const start = Math.floor(bw * 0.25);
    const end = Math.floor(bw * 0.75);
    let bestX = Math.floor(bw / 2);
    let bestScore = Infinity;
    for (let x = start; x <= end; x++) {
      if (colScores[x] < bestScore) {
        bestScore = colScores[x];
        bestX = x;
      }
    }
    const cutX = box.minX + bestX;
    const left: RawBox = { minX: box.minX, minY: box.minY, maxX: cutX, maxY: box.maxY, pixels: Math.round(box.pixels / 2) };
    const right: RawBox = { minX: Math.min(box.maxX, cutX + 1), minY: box.minY, maxX: box.maxX, maxY: box.maxY, pixels: Math.round(box.pixels / 2) };
    return [left, right];
  }

  if (!splitHorizontal && bh >= 24) {
    const rowScores = new Float32Array(bh);
    for (let y = 0; y < bh; y++) {
      let fg = 0;
      let seamEdge = 0;
      for (let x = box.minX; x <= box.maxX; x++) {
        const idx = (box.minY + y) * width + x;
        if (mask[idx]) fg++;
        seamEdge += edgeMag[idx];
      }
      rowScores[y] = fg / bw - (seamEdge / (bw * 255)) * 0.55;
    }
    const start = Math.floor(bh * 0.25);
    const end = Math.floor(bh * 0.75);
    let bestY = Math.floor(bh / 2);
    let bestScore = Infinity;
    for (let y = start; y <= end; y++) {
      if (rowScores[y] < bestScore) {
        bestScore = rowScores[y];
        bestY = y;
      }
    }
    const cutY = box.minY + bestY;
    const top: RawBox = { minX: box.minX, minY: box.minY, maxX: box.maxX, maxY: cutY, pixels: Math.round(box.pixels / 2) };
    const bottom: RawBox = { minX: box.minX, minY: Math.min(box.maxY, cutY + 1), maxX: box.maxX, maxY: box.maxY, pixels: Math.round(box.pixels / 2) };
    return [top, bottom];
  }

  return [box];
}

/**
 * 메인 결정론적 묶음·혼합 쓰레기 픽셀 분석기 (DOM 비의존 · Vitest 단위 검증 가능)
 */
export function analyzePixelsForPile(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  barcodeBoxes: NormalizedBox[] = []
): PilePixelAnalysis {
  const trace: PipelineStepTrace[] = [];
  const t0 = performance.now();

  // 1) 화질·조명 진단
  const { quality, lum } = computeImageQuality(rgba, width, height);
  trace.push({
    step: "화질·조명 진단",
    detail: `밝기 ${quality.brightness} · 대비 ${quality.contrast} · 선명도 ${quality.sharpness} (${quality.summary})`,
    ms: Math.round(performance.now() - t0),
  });

  // 2) Sobel 경계강도 + 테두리 중앙값 배경 추정
  const t1 = performance.now();
  const n = width * height;
  const edgeMag = new Float32Array(n);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const i = row + x;
      const gx =
        -lum[i - width - 1] + lum[i - width + 1] -
        2 * lum[i - 1] + 2 * lum[i + 1] -
        lum[i + width - 1] + lum[i + width + 1];
      const gy =
        -lum[i - width - 1] - 2 * lum[i - width] - lum[i - width + 1] +
        lum[i + width - 1] + 2 * lum[i + width] + lum[i + width + 1];
      edgeMag[i] = Math.min(255, Math.sqrt(gx * gx + gy * gy) * 0.35);
    }
  }

  const borderR: number[] = [];
  const borderG: number[] = [];
  const borderB: number[] = [];
  const stepX = Math.max(1, Math.floor(width / 32));
  const stepY = Math.max(1, Math.floor(height / 32));
  for (let x = 0; x < width; x += stepX) {
    for (const y of [0, 1, height - 2, height - 1]) {
      const o = (Math.max(0, Math.min(height - 1, y)) * width + x) * 4;
      borderR.push(rgba[o]);
      borderG.push(rgba[o + 1]);
      borderB.push(rgba[o + 2]);
    }
  }
  for (let y = 0; y < height; y += stepY) {
    for (const x of [0, 1, width - 2, width - 1]) {
      const o = (y * width + Math.max(0, Math.min(width - 1, x))) * 4;
      borderR.push(rgba[o]);
      borderG.push(rgba[o + 1]);
      borderB.push(rgba[o + 2]);
    }
  }
  const bgR = medianOf(borderR);
  const bgG = medianOf(borderG);
  const bgB = medianOf(borderB);

  // 색차 + 경계 결합 Saliency 맵
  const saliency = new Float32Array(n);
  let salSum = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const dr = rgba[o] - bgR;
    const dg = rgba[o + 1] - bgG;
    const db = rgba[o + 2] - bgB;
    const colorDist = Math.sqrt(dr * dr + dg * dg + db * db) / 441.67; // 0..1
    const edgeNorm = edgeMag[i] / 255;
    const s = colorDist * 0.72 + edgeNorm * 0.52;
    saliency[i] = s;
    salSum += s;
  }
  const salMean = salSum / Math.max(1, n);
  const threshold = Math.max(0.14, Math.min(0.42, salMean * 1.18 + 0.05));

  const rawMask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    rawMask[i] = saliency[i] >= threshold ? 1 : 0;
  }

  // 3×3 팽창 1회로 투명 페트·구겨진 비닐 내부 구멍 메우기
  const mask = new Uint8Array(n);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const i = row + x;
      if (
        rawMask[i] ||
        rawMask[i - 1] ||
        rawMask[i + 1] ||
        rawMask[i - width] ||
        rawMask[i + width]
      ) {
        mask[i] = 1;
      }
    }
  }

  // 3) Connected-Component Labeling (BFS)
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  const components: RawBox[] = [];
  const minPixels = Math.max(16, Math.floor(n * 0.008));

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const start = y * width + x;
      if (!mask[start] || visited[start]) continue;
      let qh = 0;
      let qt = 0;
      queue[qt++] = start;
      visited[start] = 1;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let pixels = 0;

      while (qh < qt) {
        const cur = queue[qh++];
        const cx = cur % width;
        const cy = (cur - cx) / width;
        pixels++;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        const nbs = [cur - 1, cur + 1, cur - width, cur + width];
        for (const nb of nbs) {
          if (nb >= 0 && nb < n && mask[nb] && !visited[nb]) {
            const nx = nb % width;
            if (Math.abs(nx - cx) <= 1) {
              visited[nb] = 1;
              queue[qt++] = nb;
            }
          }
        }
      }

      if (pixels >= minPixels) {
        components.push({ minX, minY, maxX, maxY, pixels });
      }
    }
  }

  // 거대하게 뭉친 묶음(1~2개 덩어리가 화면을 덮은 경우)을 내부 경계로 1단계 분할
  const splitBoxes: RawBox[] = [];
  for (const comp of components) {
    const pieces = splitMergedPileBox(comp, mask, edgeMag, width, height);
    for (const p of pieces) splitBoxes.push(p);
  }

  // 정규화 + 중복/과소 박스 정리
  let normBoxes: Array<{ box: NormalizedBox; source: "auto" | "barcode" }> = splitBoxes
    .map((b) => {
      const padX = Math.max(1, Math.round((b.maxX - b.minX) * 0.04));
      const padY = Math.max(1, Math.round((b.maxY - b.minY) * 0.04));
      const nx = clamp01((b.minX - padX) / width);
      const ny = clamp01((b.minY - padY) / height);
      const nx2 = clamp01((b.maxX + padX + 1) / width);
      const ny2 = clamp01((b.maxY + padY + 1) / height);
      return {
        box: { x: nx, y: ny, w: Math.max(0.05, nx2 - nx), h: Math.max(0.05, ny2 - ny) },
        source: "auto" as const,
      };
    })
    .filter((entry) => entry.box.w * entry.box.h >= 0.015 && entry.box.w * entry.box.h <= 0.88);

  // 감지된 바코드 영역 중 기존 영역과 겹치지 않는 것은 별도 후보로 추가
  for (const bb of barcodeBoxes) {
    const already = normBoxes.some((nb) => boxIoU(nb.box, bb) > 0.25);
    if (!already) {
      normBoxes.push({
        box: {
          x: clamp01(bb.x - 0.03),
          y: clamp01(bb.y - 0.03),
          w: clamp01(bb.w + 0.06),
          h: clamp01(bb.h + 0.06),
        },
        source: "barcode",
      });
    }
  }

  // 거의 동일한 중첩 박스(IoU > 0.72) 병합 후 상위 8개 선택
  normBoxes.sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h);
  const kept: typeof normBoxes = [];
  for (const cand of normBoxes) {
    if (kept.some((k) => boxIoU(k.box, cand.box) > 0.72)) continue;
    kept.push(cand);
    if (kept.length >= 8) break;
  }

  // 아무 전경도 잡히지 않은 균일 사진이면 중앙 1개 영역을 기본 제공
  if (kept.length === 0) {
    kept.push({ box: { x: 0.14, y: 0.14, w: 0.72, h: 0.72 }, source: "auto" });
  }

  // 읽기 쉬운 위→아래, 왼→오른쪽 순서로 정렬
  kept.sort((a, b) => {
    const rowDiff = Math.floor(a.box.y * 4) - Math.floor(b.box.y * 4);
    return rowDiff !== 0 ? rowDiff : a.box.x - b.box.x;
  });

  trace.push({
    step: "다중 영역 분할",
    detail: `연결 성분 ${components.length}개 → 최종 후보 영역 ${kept.length}개 추출`,
    ms: Math.round(performance.now() - t1),
  });

  // 4) 영역별 표면·오염·송장 단서 분석 + 겹침 쌍 계산
  const t2 = performance.now();
  const regions: DetectedRegionProposal[] = kept.map((k, idx) => {
    const cues = analyzeRegionCues(rgba, lum, edgeMag, width, height, k.box);
    return {
      id: `reg_${idx + 1}`,
      index: idx + 1,
      box: {
        x: Number(k.box.x.toFixed(4)),
        y: Number(k.box.y.toFixed(4)),
        w: Number(k.box.w.toFixed(4)),
        h: Number(k.box.h.toFixed(4)),
      },
      areaRatio: Number((k.box.w * k.box.h).toFixed(3)),
      overlapsWith: [],
      cues,
      source: k.source,
    };
  });

  let overlapPairCount = 0;
  for (let i = 0; i < regions.length; i++) {
    for (let j = i + 1; j < regions.length; j++) {
      if (boxIoU(regions[i].box, regions[j].box) >= 0.08) {
        regions[i].overlapsWith.push(regions[j].id);
        regions[j].overlapsWith.push(regions[i].id);
        overlapPairCount++;
      }
    }
  }

  const piiZones = regions.filter((r) => r.cues.piiSuspected).map((r) => r.box);
  const clutterLevel: PilePixelAnalysis["clutterLevel"] =
    regions.length >= 3 || overlapPairCount >= 1
      ? "messy_pile"
      : regions.length === 2
        ? "multi"
        : "single";

  const stainCount = regions.filter((r) => r.cues.stainSuspected).length;
  trace.push({
    step: "표면·오염·송장 단서 분석",
    detail: `겹침 ${overlapPairCount}쌍 · 오염 의심 ${stainCount}곳 · 송장 의심 ${piiZones.length}곳`,
    ms: Math.round(performance.now() - t2),
  });

  return {
    analysisWidth: width,
    analysisHeight: height,
    quality,
    clutterLevel,
    overlapPairCount,
    regions,
    piiZones,
    trace,
  };
}
