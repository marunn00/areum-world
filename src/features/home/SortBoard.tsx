import { useCallback, useEffect, useRef, useState } from "react";
import type { CategoryId } from "@/domain/schemas";
import { CATS } from "@/domain/kb";
import { resolveSortVisual, type ModelKey } from "@/domain/sortVisual";
import { createStudioContext, disposeObject3D, type CameraShot, type StudioController } from "@/shared/three/studio";
import { buildRecyclingSpecimen, type SpecimenHandle, type SpecimenKind } from "@/shared/three/models";
import { predictMeanTransition, type HandDisplayMode, type StepChoreography } from "@/shared/three/handRig";

function modelKeyToSpecimen(model: ModelKey | null, cat: CategoryId | null): SpecimenKind {
  if (cat === "pet") return "pet";
  if (model === "carton" || cat === "carton") return "carton";
  if (model === "can" || cat === "can") return "can";
  if (model === "glass" || cat === "glass") return "glass";
  if (model === "box" || cat === "paper") return "box";
  if (model === "vinyl" || cat === "vinyl") return "vinyl";
  if (cat === "special") return "special";
  return "pet";
}

function buildStepPlan(steps: string[]): Array<{ choreo: StepChoreography; shot: CameraShot; midShot: CameraShot }> {
  const total = Math.max(1, steps.length);
  return steps.map((text, idx) => {
    const t = text;
    const isRinse = /헹|씻|물|비우/.test(t);
    const isPeel = /라벨|테이프|송장|스티커|떼/.test(t);
    const isTwist = /뚜껑|돌려/.test(t);
    const isCrush = /찌그러|압착|접|눌러|납작|펼/.test(t);
    const isLast = idx === total - 1;

    if (isRinse) {
      return {
        choreo: { gesture: "rinse_hold", handPos: [0.46, -0.14, 0.34], handRot: [0.2, -0.45, 0.38], water: 1, deform: 0.04, detach: 0, actionLabel: "물로 헹구기" },
        shot: { position: [1.95, 1.45, 2.75], target: [0, 0.05, 0], fov: 34 },
        midShot: { position: [2.25, 1.75, 2.35], target: [0.05, 0.12, 0], fov: 33 },
      };
    }
    if (isPeel) {
      return {
        choreo: { gesture: "pinch_peel", handPos: [0.68, 0.08, 0.3], handRot: [0.08, -0.68, 0.52], water: 0, deform: 0.08, detach: 1, actionLabel: "라벨·테이프 떼기" },
        shot: { position: [1.35, 0.85, 2.15], target: [0.18, 0.05, 0], fov: 31 },
        midShot: { position: [1.85, 1.28, 2.48], target: [0.1, 0.08, 0], fov: 32 },
      };
    }
    if (isTwist) {
      return {
        choreo: { gesture: "twist_cap", handPos: [0.2, 0.86, 0.25], handRot: [-0.3, -0.32, 0.26], water: 0, deform: 0, detach: 0.9, actionLabel: "뚜껑 분리" },
        shot: { position: [1.45, 1.25, 2.15], target: [0, 0.38, 0], fov: 31 },
        midShot: { position: [1.85, 1.5, 2.45], target: [0, 0.25, 0], fov: 32 },
      };
    }
    if (isCrush) {
      return {
        choreo: { gesture: "press_crush", handPos: [0.42, 0.02, 0.46], handRot: [-0.24, -0.3, 0.28], water: 0, deform: 0.94, detach: 1, actionLabel: "주름 압착 · 접기" },
        shot: { position: [-1.45, 1.15, 2.45], target: [0, 0.0, 0], fov: 33 },
        midShot: { position: [0.4, 1.55, 2.7], target: [0, 0.05, 0], fov: 32 },
      };
    }
    if (isLast) {
      return {
        choreo: { gesture: "place_drop", handPos: [0.48, 0.3, 0.32], handRot: [0.15, -0.4, 0.24], water: 0, deform: 0.92, detach: 1, actionLabel: "전용함 배출" },
        shot: { position: [0.25, 2.35, 2.35], target: [0, -0.05, 0], fov: 34 },
        midShot: { position: [1.2, 1.95, 2.55], target: [0, 0.02, 0], fov: 33 },
      };
    }
    return {
      choreo: { gesture: "open", handPos: [0.52, 0.14, 0.34], handRot: [0.12, -0.42, 0.25], water: 0, deform: 0.1, detach: 0.2, actionLabel: `${idx + 1}단계 준비` },
      shot: { position: [1.85, 1.25, 2.65], target: [0, 0.02, 0], fov: 34 },
      midShot: { position: [2.1, 1.5, 2.4], target: [0, 0.06, 0], fov: 33 },
    };
  });
}

export function SortBoard({ item, category, steps }: { item: string; category: CategoryId | null; steps: string[] }) {
  const visual = resolveSortVisual(item, category, steps.length);
  const specimenKind = modelKeyToSpecimen(visual.model, category);
  const plan = buildStepPlan(steps.length ? steps : ["내용물을 비우고 물로 헹궈요"]);

  const hostRef = useRef<HTMLDivElement | null>(null);
  const studioRef = useRef<StudioController | null>(null);
  const specimenRef = useRef<SpecimenHandle | null>(null);

  const [idx, setIdx] = useState(0);
  const [phaseHud, setPhaseHud] = useState(plan[0].choreo.actionLabel);
  const [predictingMid, setPredictingMid] = useState(false);
  const [handMode, setHandMode] = useState<HandDisplayMode>("auto");
  const [webglFailed, setWebglFailed] = useState(false);

  const idxRef = useRef(0);
  const prevIdxRef = useRef(0);
  const transRef = useRef(1);
  const handModeRef = useRef<HandDisplayMode>("auto");
  const planRef = useRef(plan);
  planRef.current = plan;
  idxRef.current = idx;
  handModeRef.current = handMode;

  const cycleHandMode = () =>
    setHandMode((m) => (m === "auto" ? "ghost" : m === "ghost" ? "hidden" : "auto"));

  const go = useCallback((nextRaw: number) => {
    const p = planRef.current;
    const next = ((nextRaw % p.length) + p.length) % p.length;
    const prevIdx = idxRef.current;
    prevIdxRef.current = prevIdx;
    idxRef.current = next;
    transRef.current = 0.08;
    setIdx(next);
    setPredictingMid(true);
    setPhaseHud(`중간 동작 예측 · ${p[prevIdx].choreo.actionLabel} → ${p[next].choreo.actionLabel}`);
    studioRef.current?.setShotViaMidpoint(p[next].midShot, p[next].shot, 1.0);
  }, []);

  const advanceRef = useRef<() => void>(() => {});
  advanceRef.current = () => go(idxRef.current + 1);

  useEffect(() => {
    setIdx(0);
    prevIdxRef.current = 0;
    transRef.current = 1;
    setPhaseHud(planRef.current[0].choreo.actionLabel);
  }, [item, category]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    let lastMid = false;
    let lastLabel = "";
    const studio = createStudioContext(el, {
      fov: 34,
      initialShot: planRef.current[0].shot,
      autoRotate: false,
      enableZoom: false,
      onTap: () => advanceRef.current(),
      onFrame: (elapsed, dt) => {
        if (transRef.current < 1) {
          transRef.current = Math.min(1, transRef.current + dt * 0.95);
        }
        const p = planRef.current;
        const fromC = p[prevIdxRef.current]?.choreo ?? p[0].choreo;
        const toC = p[idxRef.current]?.choreo ?? p[0].choreo;
        const pred = predictMeanTransition(fromC, toC, transRef.current, elapsed);
        if (pred.isPredictingMid !== lastMid || pred.statusLabel !== lastLabel) {
          lastMid = pred.isPredictingMid;
          lastLabel = pred.statusLabel;
          setPredictingMid(pred.isPredictingMid);
          setPhaseHud(pred.statusLabel);
        }
        specimenRef.current?.update(elapsed, idxRef.current, false, {
          water: pred.water,
          deform: pred.deform,
          detach: pred.detach,
          handPose: { ...pred.pose, displayMode: handModeRef.current },
        });
      },
    });
    if (!studio) {
      setWebglFailed(true);
      return;
    }
    studioRef.current = studio;

    const sp = buildRecyclingSpecimen(specimenKind);
    studio.scene.add(sp.group);
    specimenRef.current = sp;

    return () => {
      studio.dispose();
      studioRef.current = null;
      specimenRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const studio = studioRef.current;
    if (!studio) return;
    if (specimenRef.current) {
      studio.scene.remove(specimenRef.current.group);
      disposeObject3D(specimenRef.current.group);
    }
    const nextSp = buildRecyclingSpecimen(specimenKind);
    studio.scene.add(nextSp.group);
    specimenRef.current = nextSp;
    studio.setShot(planRef.current[0].shot);
  }, [specimenKind]);

  if (!visual.model && !visual.bin) return null;
  const catName = visual.bin ? CATS[visual.bin].name : "분리배출";

  return (
    <div className="sb-board" role="region" aria-label={`${item} 분리배출 3D 정리 보드`}>
      <div className="sb-head">
        <span className="sb-title">3D 손 동작 정리 보드</span>
        <span className="tiny" style={{ margin: 0 }}>{visual.label || catName} · 화면을 탭해 진행</span>
      </div>
      <div className="sb-stage sb-stage-3d">
        {webglFailed ? (
          <div className="stage-fallback">3D 보드를 표시할 수 없어요. 아래 단계 안내를 확인해 주세요.</div>
        ) : (
          <div ref={hostRef} className="stage-canvas" aria-label={`${item} 3D 분리배출 모형 — 클릭하면 다음 동작으로 전환`} />
        )}
        <div className="stage-hud-top">
          <span className={`hud-pill${predictingMid ? " mid-predict" : ""}`}>
            {predictingMid ? "✦ " : `${idx + 1}/${steps.length} · `}
            {phaseHud}
          </span>
          <button
            type="button"
            className="hud-hint"
            style={{ cursor: "pointer", border: "1px solid rgba(15,23,42,0.12)" }}
            onClick={(e) => {
              e.stopPropagation();
              cycleHandMode();
            }}
            aria-label="손 안내 표시 전환"
          >
            {handMode === "auto" ? "손: 자연스럽게" : handMode === "ghost" ? "손: 은은하게" : "손: 숨김"}
          </button>
        </div>
      </div>
      <p className="sb-step" aria-live="polite">{steps[idx]}</p>
      <div className="sb-nav">
        <div className="sb-dots" role="group" aria-label="배출 단계 선택">
          {steps.map((_, i) => (
            <button
              key={i}
              type="button"
              className={`sb-dot ${i === idx ? "on" : ""}`}
              aria-label={`${i + 1}단계`}
              aria-current={i === idx ? "step" : undefined}
              onClick={() => go(i)}
            />
          ))}
        </div>
        <button type="button" className="btn sm pri" onClick={() => go(idx + 1)}>
          {idx + 1 < steps.length ? "다음 손 동작 →" : "처음부터 다시 ↻"}
        </button>
      </div>
    </div>
  );
}

