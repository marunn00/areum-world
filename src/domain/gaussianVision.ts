import type { CategoryId } from "./schemas";
import type { NormalizedBox } from "./pileImageAnalysis";

/**
 * Spatial 2D Gaussian distribution (mean μ, covariance Σ, principal eigenvectors)
 * computed deterministically from foreground gradient + chroma energy inside a region.
 */
export interface SpatialGaussianEllipse {
  /** Normalized centroid [0..1] on full image */
  muX: number;
  muY: number;
  /** 1-sigma semi-axis radii in normalized image coordinates */
  rx1: number;
  ry1: number;
  /** 2-sigma semi-axis radii */
  rx2: number;
  ry2: number;
  /** Principal axis orientation in degrees (-90..90) */
  angleDeg: number;
  /** Principal eigenvector unit direction (cos θ, sin θ) */
  v1: [number, number];
  /** Secondary eigenvector unit direction (-sin θ, cos θ) */
  v2: [number, number];
  /** Eigenvalue elongation ratio λ1 / (λ2 + ε) */
  anisotropy: number;
  /** Covariance matrix entries (normalized) */
  cov: { sxx: number; sxy: number; syy: number };
}

export interface GaussianKeypoint {
  x: number;
  y: number;
  weight: number;
  cue: string;
}

export interface GaussianVectorDim {
  id: string;
  label: string;
  value: number;      // 0..1 normalized observed value
  zScore: number;     // signed σ distance relative to matched prototype
  contribution: number; // 0..100 visual weight
}

export interface GaussianCandidateScore {
  category: CategoryId;
  mahalanobis: number;
  probability: number; // 0..100 integer %
}

export interface GaussianStageSummary {
  stage: 1 | 2 | 3;
  name: string;
  metric: string;
  detail: string;
}

export interface GaussianRecognitionReport {
  spatial: SpatialGaussianEllipse;
  keypoints: GaussianKeypoint[];
  featureDims: GaussianVectorDim[];
  candidates: GaussianCandidateScore[];
  topCategory: CategoryId;
  topConfidence: number; // 0..100
  refinementNotes: string[];
  stages: GaussianStageSummary[];
}

interface PrototypeSpec {
  cat: CategoryId;
  /** Mean vector μ_c over [warmth, lum, sat, specularity, edgeDensity, wrinkleVar, aspectNorm, stainRed] */
  mean: [number, number, number, number, number, number, number, number];
  /** Std-dev diagonal σ_c */
  std: [number, number, number, number, number, number, number, number];
}

const DIM_META: Array<{ id: string; label: string }> = [
  { id: "warmth", label: "색온도(R-B)" },
  { id: "lum", label: "명도(μ_Y)" },
  { id: "sat", label: "채도(μ_S)" },
  { id: "spec", label: "반사광택(σ_H)" },
  { id: "edge", label: "경계밀도(∇I)" },
  { id: "wrinkle", label: "주름분산(σ_W)" },
  { id: "aspect", label: "주축종횡비" },
  { id: "stain", label: "오염적색도" },
];

const PROTOTYPES: PrototypeSpec[] = [
  {
    cat: "paper",
    mean: [0.68, 0.54, 0.36, 0.04, 0.22, 0.2, 0.56, 0.04],
    std: [0.14, 0.16, 0.14, 0.07, 0.12, 0.14, 0.22, 0.06],
  },
  {
    cat: "pet",
    mean: [0.44, 0.78, 0.15, 0.32, 0.24, 0.24, 0.34, 0.02],
    std: [0.14, 0.15, 0.14, 0.18, 0.12, 0.15, 0.22, 0.05],
  },
  {
    cat: "can",
    mean: [0.47, 0.62, 0.12, 0.24, 0.26, 0.22, 0.42, 0.02],
    std: [0.12, 0.16, 0.12, 0.15, 0.13, 0.14, 0.22, 0.05],
  },
  {
    cat: "vinyl",
    mean: [0.52, 0.58, 0.52, 0.18, 0.36, 0.48, 0.54, 0.05],
    std: [0.22, 0.2, 0.22, 0.14, 0.15, 0.2, 0.24, 0.08],
  },
  {
    cat: "plastic",
    mean: [0.5, 0.72, 0.24, 0.16, 0.21, 0.16, 0.58, 0.04],
    std: [0.18, 0.18, 0.18, 0.12, 0.12, 0.13, 0.24, 0.07],
  },
  {
    cat: "carton",
    mean: [0.49, 0.84, 0.16, 0.1, 0.18, 0.14, 0.4, 0.02],
    std: [0.12, 0.13, 0.14, 0.1, 0.11, 0.12, 0.2, 0.05],
  },
  {
    cat: "general",
    mean: [0.64, 0.48, 0.44, 0.08, 0.25, 0.26, 0.55, 0.24],
    std: [0.2, 0.22, 0.2, 0.1, 0.15, 0.18, 0.25, 0.12],
  },
];

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * 3-Stage High-Accuracy Deterministic Gaussian Vector Recognition:
 *  Stage 1: Spatial 2D Gaussian (μ, Σ, eigenvalues λ1/λ2, eigenvectors v1/v2, salient keypoints)
 *  Stage 2: 8D Gaussian Feature Vector + Mahalanobis Prototype Matching
 *  Stage 3: Multi-Cue Refinement Gate (stain anomaly, wrinkle-vs-rigid separation, metallic specularity)
 */
export function computeGaussianRecognition(
  rgba: Uint8ClampedArray,
  lum: Float32Array,
  edgeMag: Float32Array,
  width: number,
  height: number,
  box: NormalizedBox,
  opts: { stainRatio: number; edgeDensity: number; piiSuspected: boolean }
): GaussianRecognitionReport {
  const x0 = Math.max(0, Math.floor(box.x * width));
  const y0 = Math.max(0, Math.floor(box.y * height));
  const x1 = Math.min(width - 1, Math.ceil((box.x + box.w) * width));
  const y1 = Math.min(height - 1, Math.ceil((box.y + box.h) * height));

  // Pass 1: Compute mean RGB + spatial weights
  let wSum = 0;
  let wxSum = 0;
  let wySum = 0;
  let count = 0;
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let lumSum = 0;
  let satSum = 0;
  let specCount = 0;
  let edgeSum = 0;
  let edgeSqSum = 0;

  // Track 4 quadrant peak anchors for salient Gaussian keypoints
  const qBest: Array<{ score: number; x: number; y: number; cue: string }> = [
    { score: -1, x: box.x + box.w * 0.35, y: box.y + box.h * 0.35, cue: "반사광 피크" },
    { score: -1, x: box.x + box.w * 0.65, y: box.y + box.h * 0.35, cue: "경계 주름 피크" },
    { score: -1, x: box.x + box.w * 0.35, y: box.y + box.h * 0.65, cue: "표면 색도 중심" },
    { score: -1, x: box.x + box.w * 0.65, y: box.y + box.h * 0.65, cue: "질감 변화점" },
  ];

  const cxBox = box.x + box.w * 0.5;
  const cyBox = box.y + box.h * 0.5;

  for (let y = y0; y <= y1; y++) {
    const row = y * width;
    const ny = (y + 0.5) / Math.max(1, height);
    for (let x = x0; x <= x1; x++) {
      const idx = row + x;
      const o = idx * 4;
      const r = rgba[o];
      const g = rgba[o + 1];
      const b = rgba[o + 2];
      const yVal = lum[idx];
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      const em = edgeMag[idx] / 255;

      const nx = (x + 0.5) / Math.max(1, width);
      // Center-tapered energy weight emphasizing object silhouette & internal texture
      const dxC = (nx - cxBox) / Math.max(0.02, box.w * 0.5);
      const dyC = (ny - cyBox) / Math.max(0.02, box.h * 0.5);
      const radialPrior = Math.exp(-0.5 * (dxC * dxC + dyC * dyC));
      const energy = 0.25 + em * 2.2 + sat * 0.9 + (yVal > 228 ? 0.8 : 0);
      const w = radialPrior * energy;

      wSum += w;
      wxSum += w * nx;
      wySum += w * ny;

      count++;
      rSum += r;
      gSum += g;
      bSum += b;
      lumSum += yVal / 255;
      satSum += sat;
      if (yVal >= 226 && sat <= 0.2) specCount++;
      edgeSum += em;
      edgeSqSum += em * em;

      // Keypoint saliency per quadrant
      const qi = (nx >= cxBox ? 1 : 0) + (ny >= cyBox ? 2 : 0);
      let cue = qBest[qi].cue;
      let kpScore = w;
      if (r >= 130 && r - g >= 58 && r - b >= 70) {
        kpScore += 2.2;
        cue = "오염·양념 피크";
      } else if (yVal >= 232 && sat <= 0.16) {
        kpScore += 1.4;
        cue = "광택·반사 피크";
      } else if (em > 0.22) {
        kpScore += 1.1;
        cue = "주름·윤곽 피크";
      }
      if (kpScore > qBest[qi].score) {
        qBest[qi] = { score: kpScore, x: nx, y: ny, cue };
      }
    }
  }

  const safeW = Math.max(1e-6, wSum);
  const muX = clamp(wxSum / safeW, box.x, box.x + box.w);
  const muY = clamp(wySum / safeW, box.y, box.y + box.h);

  // Pass 2: Spatial 2x2 Covariance Matrix Σ
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let y = y0; y <= y1; y++) {
    const row = y * width;
    const ny = (y + 0.5) / Math.max(1, height);
    const dy = ny - muY;
    for (let x = x0; x <= x1; x++) {
      const idx = row + x;
      const o = idx * 4;
      const maxC = Math.max(rgba[o], rgba[o + 1], rgba[o + 2]);
      const minC = Math.min(rgba[o], rgba[o + 1], rgba[o + 2]);
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      const em = edgeMag[idx] / 255;
      const nx = (x + 0.5) / Math.max(1, width);
      const dx = nx - muX;
      const dxC = (nx - cxBox) / Math.max(0.02, box.w * 0.5);
      const dyC = (ny - cyBox) / Math.max(0.02, box.h * 0.5);
      const w = Math.exp(-0.5 * (dxC * dxC + dyC * dyC)) * (0.25 + em * 2.2 + sat * 0.9);
      sxx += w * dx * dx;
      sxy += w * dx * dy;
      syy += w * dy * dy;
    }
  }

  sxx = Math.max(1e-6, sxx / safeW);
  sxy = sxy / safeW;
  syy = Math.max(1e-6, syy / safeW);

  // Closed-form 2x2 symmetric eigendecomposition
  const trace = sxx + syy;
  const diff = sxx - syy;
  const disc = Math.sqrt(Math.max(0, diff * diff + 4 * sxy * sxy));
  const lambda1 = Math.max(1e-6, 0.5 * (trace + disc));
  const lambda2 = Math.max(1e-6, 0.5 * (trace - disc));
  const thetaRad = 0.5 * Math.atan2(2 * sxy, diff);
  const angleDeg = Number(((thetaRad * 180) / Math.PI).toFixed(1));
  const v1: [number, number] = [Math.cos(thetaRad), Math.sin(thetaRad)];
  const v2: [number, number] = [-Math.sin(thetaRad), Math.cos(thetaRad)];

  // 1σ and 2σ radii bounded gracefully to box extent
  const maxR = Math.max(box.w, box.h) * 0.62;
  const rx1 = clamp(Math.sqrt(lambda1) * 1.35, 0.014, maxR * 0.72);
  const ry1 = clamp(Math.sqrt(lambda2) * 1.35, 0.012, maxR * 0.72);
  const rx2 = clamp(rx1 * 1.65, 0.024, maxR);
  const ry2 = clamp(ry1 * 1.65, 0.02, maxR);
  const anisotropy = Number(Math.sqrt(lambda1 / lambda2).toFixed(2));

  const spatial: SpatialGaussianEllipse = {
    muX: Number(muX.toFixed(4)),
    muY: Number(muY.toFixed(4)),
    rx1: Number(rx1.toFixed(4)),
    ry1: Number(ry1.toFixed(4)),
    rx2: Number(rx2.toFixed(4)),
    ry2: Number(ry2.toFixed(4)),
    angleDeg,
    v1: [Number(v1[0].toFixed(3)), Number(v1[1].toFixed(3))],
    v2: [Number(v2[0].toFixed(3)), Number(v2[1].toFixed(3))],
    anisotropy,
    cov: {
      sxx: Number(sxx.toFixed(6)),
      sxy: Number(sxy.toFixed(6)),
      syy: Number(syy.toFixed(6)),
    },
  };

  // Stage 2: 8D Feature Vector x ∈ [0..1]^8
  const denom = Math.max(1, count);
  const meanR = rSum / denom / 255;
  const meanB = bSum / denom / 255;
  const warmth = clamp(0.5 + (meanR - meanB) * 1.15, 0, 1);
  const lumMean = clamp(lumSum / denom, 0, 1);
  const satMean = clamp(satSum / denom, 0, 1);
  const specRatio = clamp((specCount / denom) * 2.4, 0, 1);
  const edgeMean = clamp(opts.edgeDensity * 1.4, 0, 1);
  const edgeVar = Math.max(0, edgeSqSum / denom - Math.pow(edgeSum / denom, 2));
  const wrinkleVar = clamp(Math.sqrt(edgeVar) * 4.5, 0, 1);
  const aspectRaw = box.h > 0 ? box.w / box.h : 1;
  const aspectNorm = clamp(aspectRaw / 2.2, 0.1, 1);
  const stainRed = clamp(opts.stainRatio * 2.8, 0, 1);

  const vec: [number, number, number, number, number, number, number, number] = [
    warmth,
    lumMean,
    satMean,
    specRatio,
    edgeMean,
    wrinkleVar,
    aspectNorm,
    stainRed,
  ];

  // Diagonal Mahalanobis distance to each Gaussian category prototype
  const rawDists = PROTOTYPES.map((p) => {
    let sumSq = 0;
    for (let i = 0; i < 8; i++) {
      const z = (vec[i] - p.mean[i]) / p.std[i];
      sumSq += z * z;
    }
    const dM = Math.sqrt(sumSq / 8);
    return { cat: p.cat, dM };
  });

  // Stage 3: High-Accuracy Multi-Cue Refinement Gate
  const refinementNotes: string[] = [];
  const adjustedLogits = rawDists.map(({ cat, dM }) => {
    let logit = -dM * 2.15;
    if (opts.stainRatio >= 0.13) {
      if (cat === "general") logit += 2.4;
      else logit -= 0.7;
    }
    if (wrinkleVar >= 0.36 && satMean >= 0.28 && cat === "vinyl") {
      logit += 0.65;
    }
    if (specRatio >= 0.22 && satMean <= 0.22 && anisotropy >= 1.25 && (cat === "pet" || cat === "can")) {
      logit += 0.55;
    }
    if (warmth >= 0.62 && specRatio <= 0.1 && opts.stainRatio < 0.13 && cat === "paper") {
      logit += 0.75;
    }
    if (opts.piiSuspected && cat === "paper") {
      logit += 0.35;
    }
    return { cat, dM, logit };
  });

  if (opts.stainRatio >= 0.13) {
    refinementNotes.push("적색 오염 게이트 작동 → 종량제 확률 상향 보정");
  }
  if (wrinkleVar >= 0.36 && satMean >= 0.28) {
    refinementNotes.push("높은 주름 기울기 분산(σ_W) 감지 → 비닐·파우치 가중");
  }
  if (specRatio >= 0.22 && satMean <= 0.22) {
    refinementNotes.push("선형 반사광 + 이방성 주축(λ₁/λ₂) → 페트·캔 정밀 분리");
  }
  if (warmth >= 0.62 && specRatio <= 0.1 && opts.stainRatio < 0.13) {
    refinementNotes.push("무광 크라프트 색온도 일치 → 골판지·종이 가중");
  }
  if (refinementNotes.length === 0) {
    refinementNotes.push("8차원 마할라노비스 거리 기반 균형 매칭 완료");
  }

  // Softmax posterior probabilities
  const maxLogit = Math.max(...adjustedLogits.map((a) => a.logit));
  const exps = adjustedLogits.map((a) => ({ ...a, e: Math.exp(a.logit - maxLogit) }));
  const sumExp = exps.reduce((s, a) => s + a.e, 0) || 1;

  const candidates: GaussianCandidateScore[] = exps
    .map((a) => ({
      category: a.cat,
      mahalanobis: Number(a.dM.toFixed(2)),
      probability: Math.max(1, Math.round((a.e / sumExp) * 100)),
    }))
    .sort((a, b) => b.probability - a.probability)
    .slice(0, 3);

  const top = candidates[0] ?? { category: "plastic" as CategoryId, mahalanobis: 1.5, probability: 50 };
  const matchedProto = PROTOTYPES.find((p) => p.cat === top.category) ?? PROTOTYPES[0];

  // Per-dimension closeness & contribution for UI visualization
  const featureDims: GaussianVectorDim[] = DIM_META.map((m, i) => {
    const z = (vec[i] - matchedProto.mean[i]) / matchedProto.std[i];
    const closeness = Math.exp(-0.45 * z * z);
    return {
      id: m.id,
      label: m.label,
      value: Number(vec[i].toFixed(2)),
      zScore: Number(z.toFixed(2)),
      contribution: Math.round(closeness * 100),
    };
  }).sort((a, b) => b.contribution - a.contribution);

  const maxKp = Math.max(...qBest.map((k) => k.score), 1);
  const keypoints: GaussianKeypoint[] = qBest
    .filter((k) => k.score > 0)
    .map((k) => ({
      x: Number(k.x.toFixed(4)),
      y: Number(k.y.toFixed(4)),
      weight: Number(clamp(k.score / maxKp, 0.25, 1).toFixed(2)),
      cue: k.cue,
    }));

  const stages: GaussianStageSummary[] = [
    {
      stage: 1,
      name: "공간 가우스 분포",
      metric: `θ ${angleDeg}° · 이방성 ${anisotropy}×`,
      detail: `중심 μ(${Math.round(muX * 100)}%, ${Math.round(muY * 100)}%) 기준 1σ·2σ 타원과 주축 고유벡터 추출`,
    },
    {
      stage: 2,
      name: "8D 가우스 벡터 매칭",
      metric: `d_M = ${top.mahalanobis}σ`,
      detail: `상위 일치 축: ${featureDims.slice(0, 2).map((d) => d.label).join(" · ")}`,
    },
    {
      stage: 3,
      name: "정밀 교차 보정",
      metric: `확률 ${top.probability}%`,
      detail: refinementNotes[0],
    },
  ];

  return {
    spatial,
    keypoints,
    featureDims,
    candidates,
    topCategory: top.category,
    topConfidence: top.probability,
    refinementNotes,
    stages,
  };
}
