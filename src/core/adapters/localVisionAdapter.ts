import type { CategoryId } from "@/domain/schemas";
import {
  analyzePixelsForPile,
  analyzeRegionCues,
  boxIoU,
  computeImageQuality,
  type DetectedRegionProposal,
  type ImageQualityMetrics,
  type NormalizedBox,
  type PipelineStepTrace,
} from "@/domain/pileImageAnalysis";
import { db } from "../db";

export interface ProcessedPhoto {
  thumbBlob: Blob;
  thumbPreviewUrl: string;
  width: number;
  height: number;
  kb: number;
  piiBlurred: boolean;
  barcode: string | null;
  matchedProductId: string | null;
  matchedProductName: string | null;
  topCandidates: Array<{ category: CategoryId; score: number }>;
  note: string;
}

export interface DetectedBarcodeHit {
  rawValue: string;
  box: NormalizedBox | null;
  matchedProductId: string | null;
  matchedProductName: string | null;
}

export interface PileRegionCapture {
  id: string;
  index: number;
  box: NormalizedBox;
  overlapsWith: string[];
  cues: DetectedRegionProposal["cues"];
  source: "auto" | "barcode" | "user";
  cropBlob: Blob;
  cropPreviewUrl: string;
  barcode: string | null;
  matchedProductId: string | null;
  matchedProductName: string | null;
  piiMasked: boolean;
}

export interface PilePhotoSession {
  sessionId: string;
  fileName: string;
  originalWidth: number;
  originalHeight: number;
  kb: number;
  previewUrl: string;
  enhancedPreviewUrl: string | null;
  quality: ImageQualityMetrics;
  clutterLevel: "single" | "multi" | "messy_pile";
  overlapPairCount: number;
  barcodes: DetectedBarcodeHit[];
  regions: PileRegionCapture[];
  piiZones: NormalizedBox[];
  piiAutoMasked: boolean;
  trace: PipelineStepTrace[];
  isDemoSample?: boolean;
  /** 사용자 영역 추가 시 재사용할 축소 분석 캔버스(최대 960px, 세션 종료 시 해제) */
  _previewCanvas: HTMLCanvasElement;
}

interface NativeBarcodeHit {
  rawValue?: string;
  boundingBox?: { x: number; y: number; width: number; height: number };
}

async function detectAllBarcodes(canvas: HTMLCanvasElement): Promise<DetectedBarcodeHit[]> {
  const hits: DetectedBarcodeHit[] = [];
  try {
    const BD = (
      window as unknown as {
        BarcodeDetector?: new (opts: { formats: string[] }) => {
          detect: (src: CanvasImageSource) => Promise<NativeBarcodeHit[]>;
        };
      }
    ).BarcodeDetector;
    if (!BD) return hits;
    const det = new BD({ formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128"] });
    const found = await det.detect(canvas);
    const seen = new Set<string>();
    for (const f of found) {
      if (!f.rawValue || seen.has(f.rawValue)) continue;
      seen.add(f.rawValue);
      let box: NormalizedBox | null = null;
      if (f.boundingBox && canvas.width > 0 && canvas.height > 0) {
        box = {
          x: Math.max(0, Math.min(1, f.boundingBox.x / canvas.width)),
          y: Math.max(0, Math.min(1, f.boundingBox.y / canvas.height)),
          w: Math.max(0.04, Math.min(1, f.boundingBox.width / canvas.width)),
          h: Math.max(0.04, Math.min(1, f.boundingBox.height / canvas.height)),
        };
      }
      const dictHit = await db.barcodeDict.get(f.rawValue);
      hits.push({
        rawValue: f.rawValue,
        box,
        matchedProductId: dictHit?.productId ?? null,
        matchedProductName: dictHit?.productName ?? null,
      });
    }
  } catch {
    return hits;
  }
  return hits;
}

function drawMosaicInto(
  targetCtx: CanvasRenderingContext2D,
  sourceCanvas: HTMLCanvasElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  blockPx = 10
) {
  const mw = Math.max(6, Math.round(dw / blockPx));
  const mh = Math.max(6, Math.round(dh / blockPx));
  const mCanvas = document.createElement("canvas");
  mCanvas.width = mw;
  mCanvas.height = mh;
  const mctx = mCanvas.getContext("2d")!;
  mctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, mw, mh);
  const prevSmooth = targetCtx.imageSmoothingEnabled;
  targetCtx.imageSmoothingEnabled = false;
  targetCtx.drawImage(mCanvas, 0, 0, mw, mh, dx, dy, dw, dh);
  targetCtx.imageSmoothingEnabled = prevSmooth;
}

async function canvasToJpegBlob(canvas: HTMLCanvasElement, quality = 0.78): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("이미지 변환 실패"))), "image/jpeg", quality);
  });
}

/**
 * 어둡거나 대비가 낮은 묶음 사진을 보기 좋게 선형 스트레치+감마 보정한다.
 */
function buildEnhancedCanvas(src: HTMLCanvasElement, brightness: number): HTMLCanvasElement {
  const out = document.createElement("canvas");
  out.width = src.width;
  out.height = src.height;
  const ctx = out.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(src, 0, 0);
  const imgData = ctx.getImageData(0, 0, out.width, out.height);
  const d = imgData.data;
  const gamma = brightness < 30 ? 0.72 : 0.88;
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) {
    const norm = Math.pow(i / 255, gamma);
    // 약간의 대비 신장 (1.12배)
    const stretched = (norm - 0.5) * 1.12 + 0.5;
    lut[i] = Math.max(0, Math.min(255, Math.round(stretched * 255)));
  }
  for (let i = 0; i < d.length; i += 4) {
    d[i] = lut[d[i]];
    d[i + 1] = lut[d[i + 1]];
    d[i + 2] = lut[d[i + 2]];
  }
  ctx.putImageData(imgData, 0, 0);
  return out;
}

async function cropRegionFromCanvas(
  sourceCanvas: HTMLCanvasElement,
  box: NormalizedBox,
  applyMosaic: boolean
): Promise<{ blob: Blob; url: string }> {
  const sx = Math.max(0, Math.floor(box.x * sourceCanvas.width));
  const sy = Math.max(0, Math.floor(box.y * sourceCanvas.height));
  const sw = Math.max(8, Math.min(sourceCanvas.width - sx, Math.ceil(box.w * sourceCanvas.width)));
  const sh = Math.max(8, Math.min(sourceCanvas.height - sy, Math.ceil(box.h * sourceCanvas.height)));

  const scale = Math.min(1, 160 / Math.max(sw, sh));
  const tw = Math.max(24, Math.round(sw * scale));
  const th = Math.max(24, Math.round(sh * scale));

  const c = document.createElement("canvas");
  c.width = tw;
  c.height = th;
  const ctx = c.getContext("2d")!;
  if (applyMosaic) {
    drawMosaicInto(ctx, sourceCanvas, sx, sy, sw, sh, 0, 0, tw, th, 9);
  } else {
    ctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, tw, th);
  }
  const blob = await canvasToJpegBlob(c, 0.76);
  return { blob, url: URL.createObjectURL(blob) };
}

/**
 * 다중·묶음 쓰레기 사진 온디바이스 정밀 분석:
 * 1) 메모리 안전 리사이즈(<=960px 프리뷰, <=160px 분할 분석 그리드) 후 원본 ObjectURL 즉시 해제
 * 2) 화질(밝기·대비·선명도) 진단 및 저조도 자동 대비 보정 사본 생성
 * 3) 다중 바코드 스캔 + 자체 바코드 사전 조회 (ODbL 완전 격리)
 * 4) 연결 성분·겹침 분할로 여러 쓰레기 후보 영역(최대 8개) 자동 추출
 * 5) 영역별 표면·오염·송장 의심 단서 추출 + 송장 의심 영역 물리적 모자이크 크롭
 */
export async function analyzePilePhoto(
  file: File,
  options: { applyPiiBlur: boolean; isDemoSample?: boolean }
): Promise<PilePhotoSession> {
  const objUrl = URL.createObjectURL(file);
  const tStart = performance.now();
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("이미지를 불러올 수 없어요."));
      el.src = objUrl;
    });

    const pScale = Math.min(1, 960 / Math.max(img.width, img.height));
    const pw = Math.max(1, Math.round(img.width * pScale));
    const ph = Math.max(1, Math.round(img.height * pScale));
    const previewCanvas = document.createElement("canvas");
    previewCanvas.width = pw;
    previewCanvas.height = ph;
    const pctx = previewCanvas.getContext("2d", { willReadFrequently: true })!;
    pctx.drawImage(img, 0, 0, pw, ph);

    const resizeMs = Math.round(performance.now() - tStart);

    // 다중 바코드 스캔
    const tBc = performance.now();
    const barcodes = await detectAllBarcodes(previewCanvas);
    const bcMs = Math.round(performance.now() - tBc);

    // 빠른 분할용 160px 분석 그리드
    const aScale = Math.min(1, 160 / Math.max(pw, ph));
    const aw = Math.max(32, Math.round(pw * aScale));
    const ah = Math.max(32, Math.round(ph * aScale));
    const aCanvas = document.createElement("canvas");
    aCanvas.width = aw;
    aCanvas.height = ah;
    const actx = aCanvas.getContext("2d", { willReadFrequently: true })!;
    actx.drawImage(previewCanvas, 0, 0, aw, ah);
    const aData = actx.getImageData(0, 0, aw, ah).data;

    const barcodeBoxes = barcodes.map((b) => b.box).filter((b): b is NormalizedBox => b !== null);
    const pixelAnalysis = analyzePixelsForPile(aData, aw, ah, barcodeBoxes);

    // 저조도·저대비 사진이면 대비 보정 프리뷰 생성
    let enhancedPreviewUrl: string | null = null;
    if (pixelAnalysis.quality.needsEnhancement) {
      const enhCanvas = buildEnhancedCanvas(previewCanvas, pixelAnalysis.quality.brightness);
      const enhBlob = await canvasToJpegBlob(enhCanvas, 0.84);
      enhancedPreviewUrl = URL.createObjectURL(enhBlob);
    }

    const previewBlob = await canvasToJpegBlob(previewCanvas, 0.84);
    const previewUrl = URL.createObjectURL(previewBlob);

    // 영역별 크롭 썸네일 생성 + 바코드 매칭 연결
    const regions: PileRegionCapture[] = [];
    for (const reg of pixelAnalysis.regions) {
      let bcMatch: DetectedBarcodeHit | null = null;
      for (const bc of barcodes) {
        if (bc.box && boxIoU(reg.box, bc.box) > 0.15) {
          bcMatch = bc;
          break;
        }
      }
      const piiMasked = options.applyPiiBlur && reg.cues.piiSuspected;
      const crop = await cropRegionFromCanvas(previewCanvas, reg.box, options.applyPiiBlur);
      regions.push({
        id: reg.id,
        index: reg.index,
        box: reg.box,
        overlapsWith: reg.overlapsWith,
        cues: reg.cues,
        source: reg.source,
        cropBlob: crop.blob,
        cropPreviewUrl: crop.url,
        barcode: bcMatch?.rawValue ?? null,
        matchedProductId: bcMatch?.matchedProductId ?? null,
        matchedProductName: bcMatch?.matchedProductName ?? null,
        piiMasked,
      });
    }

    const trace: PipelineStepTrace[] = [
      {
        step: "전처리·리사이즈",
        detail: `${img.width}×${img.height} → ${pw}×${ph}px (${Math.round(file.size / 1024)} KB, 원본 즉시 해제)`,
        ms: resizeMs,
      },
      ...pixelAnalysis.trace,
      {
        step: "다중 바코드 스캔",
        detail: barcodes.length ? `${barcodes.length}건 감지 (${barcodes.map((b) => b.rawValue).join(", ")})` : "감지된 바코드 없음",
        ms: bcMs,
      },
    ];

    return {
      sessionId: `pile_${Date.now().toString(36)}`,
      fileName: file.name,
      originalWidth: img.width,
      originalHeight: img.height,
      kb: Math.round(file.size / 1024),
      previewUrl,
      enhancedPreviewUrl,
      quality: pixelAnalysis.quality,
      clutterLevel: pixelAnalysis.clutterLevel,
      overlapPairCount: pixelAnalysis.overlapPairCount,
      barcodes,
      regions,
      piiZones: pixelAnalysis.piiZones,
      piiAutoMasked: options.applyPiiBlur,
      trace,
      isDemoSample: options.isDemoSample,
      _previewCanvas: previewCanvas,
    };
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

/**
 * 사용자가 묶음 사진 위를 직접 탭/지정해 추가한 영역을 즉시 크롭·분석한다.
 */
export async function captureCustomPileRegion(
  session: PilePhotoSession,
  box: NormalizedBox,
  nextIndex: number,
  applyPiiBlur: boolean
): Promise<PileRegionCapture> {
  const src = session._previewCanvas;
  const aScale = Math.min(1, 160 / Math.max(src.width, src.height));
  const aw = Math.max(32, Math.round(src.width * aScale));
  const ah = Math.max(32, Math.round(src.height * aScale));
  const aCanvas = document.createElement("canvas");
  aCanvas.width = aw;
  aCanvas.height = ah;
  const actx = aCanvas.getContext("2d", { willReadFrequently: true })!;
  actx.drawImage(src, 0, 0, aw, ah);
  const rgba = actx.getImageData(0, 0, aw, ah).data;
  const { lum } = computeImageQuality(rgba, aw, ah);
  const edgeMag = new Float32Array(aw * ah);
  for (let y = 1; y < ah - 1; y++) {
    const row = y * aw;
    for (let x = 1; x < aw - 1; x++) {
      const i = row + x;
      const gx = lum[i + 1] - lum[i - 1];
      const gy = lum[i + aw] - lum[i - aw];
      edgeMag[i] = Math.min(255, Math.sqrt(gx * gx + gy * gy));
    }
  }
  const cues = analyzeRegionCues(rgba, lum, edgeMag, aw, ah, box);
  const crop = await cropRegionFromCanvas(src, box, applyPiiBlur);

  return {
    id: `reg_u_${Date.now().toString(36)}_${nextIndex}`,
    index: nextIndex,
    box,
    overlapsWith: session.regions.filter((r) => boxIoU(r.box, box) >= 0.08).map((r) => r.id),
    cues,
    source: "user",
    cropBlob: crop.blob,
    cropPreviewUrl: crop.url,
    barcode: null,
    matchedProductId: null,
    matchedProductName: null,
    piiMasked: applyPiiBlur && cues.piiSuspected,
  };
}

export function disposePileSession(session: PilePhotoSession | null) {
  if (!session) return;
  URL.revokeObjectURL(session.previewUrl);
  if (session.enhancedPreviewUrl) URL.revokeObjectURL(session.enhancedPreviewUrl);
  for (const r of session.regions) {
    URL.revokeObjectURL(r.cropPreviewUrl);
  }
}

/**
 * 정리 안 된 다중·혼합 쓰레기 묶음 체험용 합성 사진 생성 (실제 픽셀 분석 파이프라인을 그대로 통과)
 */
export async function createDemoMessyPileFile(): Promise<File> {
  const c = document.createElement("canvas");
  c.width = 720;
  c.height = 540;
  const ctx = c.getContext("2d")!;

  // 원룸 바닥 배경 (연한 베이지 마루)
  ctx.fillStyle = "#e8dfd1";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = "#d9cebc";
  ctx.lineWidth = 2;
  for (let y = 60; y < c.height; y += 72) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(c.width, y);
    ctx.stroke();
  }

  // 1) 좌상단: 골판지 택배 상자 + 흰색 운송장 스티커
  ctx.save();
  ctx.translate(150, 145);
  ctx.rotate(-0.08);
  ctx.fillStyle = "#b8844c";
  ctx.fillRect(-105, -75, 210, 150);
  ctx.strokeStyle = "#7c5228";
  ctx.lineWidth = 4;
  ctx.strokeRect(-105, -75, 210, 150);
  // 박스 테이프
  ctx.fillStyle = "rgba(232,205,155,0.65)";
  ctx.fillRect(-105, -14, 210, 26);
  // 운송장 라벨 (고대비 가로 텍스트 줄)
  ctx.fillStyle = "#fbfbfb";
  ctx.fillRect(-55, -58, 122, 66);
  ctx.fillStyle = "#1d1d26";
  for (let ly = -46; ly <= -6; ly += 10) {
    ctx.fillRect(-45, ly, 92, 4);
  }
  for (let bx = -45; bx <= 45; bx += 5) {
    ctx.fillRect(bx, -2, bx % 2 === 0 ? 2 : 3, 8);
  }
  ctx.restore();

  // 2) 우상단: 투명 페트병 (광택 + 파란 뚜껑 + 초록 라벨)
  ctx.save();
  ctx.translate(545, 140);
  ctx.rotate(0.24);
  ctx.fillStyle = "#c8e6f5";
  ctx.fillRect(-38, -82, 76, 164);
  ctx.strokeStyle = "#4d89ad";
  ctx.lineWidth = 3;
  ctx.strokeRect(-38, -82, 76, 164);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(-26, -72, 14, 142);
  ctx.fillStyle = "#2b7ec4";
  ctx.fillRect(-18, -102, 36, 20);
  ctx.fillStyle = "#2fa85e";
  ctx.fillRect(-38, -15, 76, 42);
  ctx.restore();

  // 3) 중앙 하단 좌측: 빨간 양념 묻은 배달 플라스틱 용기
  ctx.save();
  ctx.translate(220, 395);
  ctx.fillStyle = "#2c2e38";
  ctx.beginPath();
  ctx.ellipse(0, 0, 96, 68, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#d93d1c";
  ctx.beginPath();
  ctx.ellipse(-8, -4, 72, 46, 0.15, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#b8220b";
  ctx.beginPath();
  ctx.ellipse(18, 10, 36, 22, -0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 4) 우하단: 구겨진 보라·노랑 과자/커피 비닐 봉지 + 옆에 금속 캔
  ctx.save();
  ctx.translate(520, 390);
  ctx.rotate(-0.14);
  ctx.fillStyle = "#6c48a6";
  ctx.fillRect(-85, -62, 155, 118);
  ctx.fillStyle = "#ffcb3d";
  ctx.fillRect(-62, -32, 108, 46);
  ctx.strokeStyle = "#3a2261";
  ctx.lineWidth = 3;
  ctx.strokeRect(-85, -62, 155, 118);
  ctx.restore();

  // 5) 중앙 우측: 은색 알루미늄 캔 (페트병/봉지 사이 겹침)
  ctx.save();
  ctx.translate(390, 270);
  ctx.rotate(0.55);
  ctx.fillStyle = "#9faab3";
  ctx.fillRect(-30, -52, 60, 104);
  ctx.fillStyle = "#eef4f8";
  ctx.fillRect(-14, -48, 12, 96);
  ctx.fillStyle = "#d64545";
  ctx.fillRect(-30, -14, 60, 28);
  ctx.restore();

  const blob = await canvasToJpegBlob(c, 0.86);
  return new File([blob], "demo_messy_pile.jpg", { type: "image/jpeg" });
}

/**
 * 기존 단일 사진 전처리 API (하위 호환 유지)
 */
export async function preprocessMobilePhoto(file: File, applyPiiBlur: boolean): Promise<ProcessedPhoto> {
  const objUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("이미지를 불러올 수 없어요."));
      el.src = objUrl;
    });

    const bigScale = Math.min(1, 1280 / Math.max(img.width, img.height));
    const bw = Math.max(1, Math.round(img.width * bigScale));
    const bh = Math.max(1, Math.round(img.height * bigScale));
    const bigCanvas = document.createElement("canvas");
    bigCanvas.width = bw;
    bigCanvas.height = bh;
    const bctx = bigCanvas.getContext("2d", { willReadFrequently: true })!;
    bctx.drawImage(img, 0, 0, bw, bh);

    const hits = await detectAllBarcodes(bigCanvas);
    const first = hits[0] ?? null;

    const topCandidates: Array<{ category: CategoryId; score: number }> = [];

    const tScale = Math.min(1, 160 / Math.max(img.width, img.height));
    const tw = Math.max(1, Math.round(img.width * tScale));
    const th = Math.max(1, Math.round(img.height * tScale));
    const tCanvas = document.createElement("canvas");
    tCanvas.width = tw;
    tCanvas.height = th;
    const tctx = tCanvas.getContext("2d")!;
    if (applyPiiBlur) {
      drawMosaicInto(tctx, bigCanvas, 0, 0, bw, bh, 0, 0, tw, th, 10);
    } else {
      tctx.drawImage(bigCanvas, 0, 0, tw, th);
    }

    const thumbBlob = await canvasToJpegBlob(tCanvas, 0.72);
    const thumbPreviewUrl = URL.createObjectURL(thumbBlob);

    return {
      thumbBlob,
      thumbPreviewUrl,
      width: img.width,
      height: img.height,
      kb: Math.round(file.size / 1024),
      piiBlurred: applyPiiBlur,
      barcode: first?.rawValue ?? null,
      matchedProductId: first?.matchedProductId ?? null,
      matchedProductName: first?.matchedProductName ?? null,
      topCandidates,
      note: first
        ? `바코드(${first.rawValue}) 감지 완료 · 아래에서 맞는 분리배출 통을 골라 확정해 주세요`
        : "모바일 경량 모드(157MB 비전 모델 미다운로드) · 임의 추정 없이 보류했어요. 직접 통을 골라 주시면 기록돼요",
    };
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

