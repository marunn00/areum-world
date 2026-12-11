import React, { useCallback, useEffect, useRef, useState } from "react";
import type { SafeNutritionRow } from "@/domain/feedbackLoop";
import type { CuratedProduct } from "@/domain/curatedCatalog";
import { CATS } from "@/domain/kb";
import {
  createStudioContext,
  disposeObject3D,
  type CameraShot,
  type StudioController,
} from "@/shared/three/studio";
import { buildTofuHelixCharacter, type TofuHelixHandle } from "@/shared/three/models";
import { buildCuratedProductTwin, type ProductTwinHandle } from "@/shared/three/productTwins";

interface NutrientMeta {
  color: string;
  studBg: string;
  role: string;
  tag: string;
}

const NUTRIENT_STYLE: Record<string, NutrientMeta> = {
  protein_g: { color: "#0d7377", studBg: "#d6f0ef", role: "근육·회복 구성", tag: "아미노 블록" },
  fiber_g: { color: "#1d836a", studBg: "#dcf5ea", role: "포만·장 밸런스", tag: "섬유 블록" },
  kcal: { color: "#2b6cb0", studBg: "#ddebfa", role: "일일 에너지", tag: "열량 블록" },
  carb_g: { color: "#3b82a6", studBg: "#e1f0f7", role: "기초 활동 에너지", tag: "탄수 블록" },
  sugar_g: { color: "#c26d1f", studBg: "#fbead8", role: "당류 섭취 참고", tag: "당류 블록" },
  fat_g: { color: "#7c6299", studBg: "#eee7f6", role: "지질 구성 참고", tag: "지방 블록" },
  sat_fat_g: { color: "#b45309", studBg: "#fae8d3", role: "포화지방 참고", tag: "포화 블록" },
  sodium_mg: { color: "#b84048", studBg: "#f9e1e3", role: "나트륨 기준치 참고", tag: "나트륨 블록" },
};

const TWIN_PHASES: Array<{
  phase: 0 | 1 | 2;
  label: string;
  shot: CameraShot;
  midShot: CameraShot;
}> = [
  {
    phase: 0,
    label: "실물 포장 3D 트윈",
    shot: { position: [1.52, 0.78, 2.86], target: [0, -0.06, 0], fov: 33 },
    midShot: { position: [1.85, 1.1, 2.55], target: [0, 0.0, 0], fov: 32 },
  },
  {
    phase: 1,
    label: "손 동작 · 뚜껑/실링 분리",
    shot: { position: [1.55, 1.12, 2.1], target: [0.08, 0.24, 0], fov: 31 },
    midShot: { position: [1.85, 1.35, 2.4], target: [0.05, 0.16, 0], fov: 32 },
  },
  {
    phase: 2,
    label: "손 동작 · 주름 압착/배출 준비",
    shot: { position: [-1.25, 0.85, 2.25], target: [0, 0.0, 0], fov: 32 },
    midShot: { position: [0.45, 1.35, 2.55], target: [0, 0.08, 0], fov: 32 },
  },
];

function proteinTier(proteinG: number | null, proteinDv: number | null): {
  title: string;
  badge: string;
  desc: string;
  level: "high" | "mid" | "low";
} {
  const g = proteinG ?? 0;
  const dv = proteinDv ?? 0;
  if (g >= 12 || dv >= 22) {
    return {
      title: "아미노 두부 큐브 · 헬릭스 각성!",
      badge: `고단백 · 기준치 ${dv}%`,
      desc: `단백질 ${g}g이 담겨 있어 아미노산 이중나선 왕관과 에다마메 위성이 힘차게 회전해요.`,
      level: "high",
    };
  }
  if (g >= 6 || dv >= 11) {
    return {
      title: "아미노 두부 큐브 · 균형 유영",
      badge: `단백질 ${g}g · ${dv}%`,
      desc: "부담 없이 챙기기 좋은 단백질 비중이에요. 아미노 헬릭스가 일정하게 돌고 있어요.",
      level: "mid",
    };
  }
  return {
    title: "아미노 두부 큐브 · 휴식 모드",
    badge: proteinG == null ? "단백질 정보 없음" : `단백질 ${g}g · ${dv}%`,
    desc: "단백질 비중이 낮은 편이에요. 두부·달걀·콩류와 함께 먹으면 헬릭스가 깨어나요.",
    level: "low",
  };
}

export const NutrientStudio: React.FC<{
  productName: string;
  rows: SafeNutritionRow[];
  curatedProduct?: CuratedProduct;
}> = ({ productName, rows, curatedProduct }) => {
  const tofuHostRef = useRef<HTMLDivElement | null>(null);
  const tofuStudioRef = useRef<StudioController | null>(null);
  const tofuCharRef = useRef<TofuHelixHandle | null>(null);

  const twinHostRef = useRef<HTMLDivElement | null>(null);
  const twinStudioRef = useRef<StudioController | null>(null);
  const twinHandleRef = useRef<ProductTwinHandle | null>(null);

  const [twinPhase, setTwinPhase] = useState<0 | 1 | 2>(0);
  const twinPhaseRef = useRef<0 | 1 | 2>(0);
  twinPhaseRef.current = twinPhase;

  const proteinRow = rows.find((r) => r.key === "protein_g");
  const proteinDv = proteinRow?.dvPct ?? 0;
  const proteinDvRef = useRef(proteinDv);
  proteinDvRef.current = proteinDv;

  const tier = proteinTier(proteinRow?.value ?? null, proteinRow?.dvPct ?? null);

  const cycleTwinPhase = useCallback(() => {
    setTwinPhase((prev) => {
      const next = ((prev + 1) % 3) as 0 | 1 | 2;
      const spec = TWIN_PHASES[next];
      twinStudioRef.current?.setShotViaMidpoint(spec.midShot, spec.shot, 0.92);
      return next;
    });
  }, []);

  const cycleRef = useRef(cycleTwinPhase);
  cycleRef.current = cycleTwinPhase;

  // Mount Tofu-Helix 3D character
  useEffect(() => {
    const el = tofuHostRef.current;
    if (!el) return;
    const studio = createStudioContext(el, {
      fov: 32,
      initialShot: { position: [0.6, 0.95, 3.65], target: [0, 0.12, 0] },
      autoRotate: false,
      enableZoom: false,
      onFrame: (elapsed) => {
        tofuCharRef.current?.update(elapsed, proteinDvRef.current);
      },
    });
    if (!studio) return;
    tofuStudioRef.current = studio;

    const tofu = buildTofuHelixCharacter();
    studio.scene.add(tofu.group);
    tofuCharRef.current = tofu;

    return () => {
      studio.dispose();
      tofuStudioRef.current = null;
      tofuCharRef.current = null;
    };
  }, []);

  // Mount Exact 3D Product Twin stage when curatedProduct is present
  useEffect(() => {
    const el = twinHostRef.current;
    if (!el || !curatedProduct) return;
    const studio = createStudioContext(el, {
      fov: 33,
      initialShot: TWIN_PHASES[0].shot,
      autoRotate: false,
      enableZoom: false,
      onTap: () => cycleRef.current(),
      onFrame: (elapsed) => {
        twinHandleRef.current?.update(elapsed, twinPhaseRef.current);
      },
    });
    if (!studio) return;
    twinStudioRef.current = studio;

    const twin = buildCuratedProductTwin(curatedProduct);
    studio.scene.add(twin.group);
    twinHandleRef.current = twin;

    return () => {
      studio.dispose();
      twinStudioRef.current = null;
      twinHandleRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(curatedProduct)]);

  // Swap exact 3D twin geometry whenever selected product changes
  useEffect(() => {
    const studio = twinStudioRef.current;
    if (!studio || !curatedProduct) return;
    if (twinHandleRef.current) {
      studio.scene.remove(twinHandleRef.current.group);
      disposeObject3D(twinHandleRef.current.group);
    }
    const nextTwin = buildCuratedProductTwin(curatedProduct);
    studio.scene.add(nextTwin.group);
    twinHandleRef.current = nextTwin;
    setTwinPhase(0);
    studio.setShot(TWIN_PHASES[0].shot);
  }, [curatedProduct]);

  const ordered = [
    ...rows.filter((r) => r.key === "protein_g" || r.key === "fiber_g"),
    ...rows.filter((r) => r.key !== "protein_g" && r.key !== "fiber_g"),
  ];

  const recycleMeta = curatedProduct ? CATS[curatedProduct.recycleCategory] : null;

  return (
    <div className="nut-studio" aria-label={`${productName} 3D 포장·영양 스튜디오`}>
      {/* 0. Exact 3D Packaging Twin Showcase (box / pouch / PET / carton / can / plastic / composite) */}
      {curatedProduct && (
        <div className="twin-showcase-card">
          <div className="twin-3d-viewport tap-flow-stage">
            <div
              ref={twinHostRef}
              className="stage-canvas"
              aria-label={`${curatedProduct.name} ${curatedProduct.twin.formBadge} 3D 실물 모형 — 클릭하면 분리배출 손 동작 전환`}
            />
            <div className="stage-hud-top">
              <span className="hud-pill">{TWIN_PHASES[twinPhase].label}</span>
              <span className="hud-hint">탭: 손 분리 시연</span>
            </div>
            <div className="stage-hud-bottom flow-pill-bar">
              <button type="button" className="hud-flow-cta" onClick={cycleTwinPhase}>
                <span>
                  {twinPhase === 0
                    ? "탭해서 뚜껑·라벨 손 분리 보기 →"
                    : twinPhase === 1
                      ? "탭해서 주름 압착 · 배출 준비 보기 →"
                      : "실물 포장 정면으로 돌아가기 ↻"}
                </span>
              </button>
            </div>
          </div>

          <div className="twin-spec-body">
            <div className="row" style={{ gap: 6, alignItems: "center", flexWrap: "wrap" }}>
              <span className="pack-form-badge" style={{ background: curatedProduct.twin.secondaryHex }}>
                {curatedProduct.twin.formBadge}
              </span>
              {recycleMeta && (
                <span className="pill ok">
                  {recycleMeta.icon} {recycleMeta.name}
                </span>
              )}
              <span className="pill">결측 0% 정밀 데이터</span>
            </div>
            <p className="sub-text" style={{ margin: "6px 0 6px", fontSize: 13 }}>
              <b>포장 재질:</b> {curatedProduct.twin.packagingDetail}
            </p>
            <ol className="twin-disposal-list">
              {curatedProduct.disposalSteps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </div>
        </div>
      )}

      {/* 1. Uncommon 3D Protein Character Showcase ("아미노 두부 큐브") */}
      <div className={`protein-hero-card level-${tier.level}`}>
        <div className="protein-3d-stage">
          <div ref={tofuHostRef} className="stage-canvas" aria-label="아미노 두부 큐브 3D 단백질 캐릭터" />
          <span className="hud-hint" style={{ position: "absolute", right: 8, bottom: 8 }}>드래그 회전</span>
        </div>
        <div className="protein-hero-copy">
          <div className="row" style={{ gap: 6, alignItems: "center" }}>
            <span className="eyebrow-tag">PROTEIN AVATAR · TOFU-HELIX</span>
            <span className={`pill ${tier.level === "high" ? "ok" : "info"}`}>{tier.badge}</span>
          </div>
          <div className="protein-hero-title">{tier.title}</div>
          <p className="sub-text" style={{ margin: "4px 0 0", fontSize: 13 }}>{tier.desc}</p>
        </div>
      </div>

      {/* 2. Tactile 3D Stud-Brick Nutrient Physicalization (Zero-Missing 8 Nutrients) */}
      <div className="brick-board" role="list" aria-label="성분별 1일 기준치 블록 시각화">
        <div className="brick-board-head">
          <b>성분별 입체 블록 시각화 (8개 성분 전체)</b>
          <span className="tiny" style={{ margin: 0 }}>블록 1칸 = 한국인 1일 기준치 10%</span>
        </div>
        {ordered.map((r) => {
          const meta = NUTRIENT_STYLE[r.key] ?? { color: "#0d7377", studBg: "#e6f2f2", role: "참고치", tag: "블록" };
          const pct = r.dvPct ?? 0;
          const filledBlocks = r.dvPct == null ? 0 : Math.min(10, Math.max(pct > 0 ? 1 : 0, Math.round(pct / 10)));
          const overflow = pct > 100;
          return (
            <div key={r.key} className="brick-row" role="listitem">
              <div className="brick-row-top">
                <div className="row nowrap" style={{ gap: 6, alignItems: "center" }}>
                  <span className="brick-dot" style={{ background: meta.color }} aria-hidden="true" />
                  <b style={{ fontSize: 13.5 }}>{r.label}</b>
                  <span className="tiny" style={{ margin: 0 }}>{meta.role}</span>
                </div>
                <div className="brick-val">
                  <b>{r.value == null ? "-" : `${r.value}${r.unit}`}</b>
                  <span>{r.dvPct == null ? "정보 없음" : `${r.dvPct}%`}</span>
                </div>
              </div>
              <div className="brick-track" aria-label={`${r.label} 기준치 ${r.dvPct ?? 0}%`}>
                {Array.from({ length: 10 }, (_, idx) => {
                  const on = idx < filledBlocks;
                  return (
                    <span
                      key={idx}
                      className={`brick-stud${on ? " on" : ""}`}
                      style={
                        on
                          ? { background: meta.color, borderColor: "rgba(15,23,42,0.18)" }
                          : { background: meta.studBg }
                      }
                    />
                  );
                })}
                {overflow && <span className="brick-over">100%+</span>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

