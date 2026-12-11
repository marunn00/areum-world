import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  createStudioContext,
  disposeObject3D,
  type CameraShot,
  type StudioController,
} from "@/shared/three/studio";
import { buildUpcycleCraft, type CraftHandle, type CraftId } from "@/shared/three/models";
import { predictMeanTransition, type HandDisplayMode, type StepChoreography } from "@/shared/three/handRig";

interface CraftStepSpec {
  title: string;
  detail: string;
  choreo: StepChoreography;
  autoShot: CameraShot;
  midShot: CameraShot;
}

interface CraftSpec {
  id: CraftId;
  title: string;
  material: string;
  duration: string;
  tools: string;
  steps: CraftStepSpec[];
}

const CRAFTS: CraftSpec[] = [
  {
    id: "pet_planter",
    title: "페트병 자가급수 화분",
    material: "투명 500mL 페트병 1개",
    duration: "약 10분",
    tools: "가위 · 면끈 · 흙 · 작은 다육식물",
    steps: [
      {
        title: "물로 씻고 절단선 표시",
        detail: "페트병을 흐르는 물로 헹군 뒤 허리선(청록 링)을 따라 가위질할 위치를 잡아요.",
        choreo: { gesture: "snip_cut", handPos: [0.68, -0.02, 0.42], handRot: [0.1, -0.6, 0.35], water: 0.72, deform: 0, detach: 0, actionLabel: "세척 · 절단선 잡기" },
        autoShot: { position: [2.75, 1.48, 3.15], target: [0, 0.02, 0], fov: 34 },
        midShot: { position: [2.45, 2.05, 2.85], target: [0, 0.14, 0], fov: 33 },
      },
      {
        title: "윗부분 뒤집어 끼우기",
        detail: "자른 윗부분을 거꾸로 뒤집어 아래 물통 위에 얹으면 물받이와 화분이 분리돼요.",
        choreo: { gesture: "place_drop", handPos: [0.46, 0.56, 0.34], handRot: [-0.35, -0.45, 0.28], water: 0, deform: 0, detach: 0.5, actionLabel: "상단 깔때기 뒤집기" },
        autoShot: { position: [1.75, 1.95, 2.25], target: [0, 0.18, 0], fov: 31 },
        midShot: { position: [2.4, 2.1, 2.65], target: [0, 0.25, 0], fov: 32 },
      },
      {
        title: "면끈 심지·물 채우기",
        detail: "병목에 면끈을 통과시켜 아래 물통에 담그면 흙으로 물이 알아서 올라가요.",
        choreo: { gesture: "rinse_hold", handPos: [0.58, -0.32, 0.36], handRot: [0.18, -0.5, 0.36], water: 0.9, deform: 0, detach: 0.8, actionLabel: "심지 연결 · 물 채우기" },
        autoShot: { position: [-2.15, 0.52, 2.38], target: [0, -0.26, 0], fov: 30 },
        midShot: { position: [0.25, 1.45, 2.85], target: [0, -0.1, 0], fov: 32 },
      },
      {
        title: "흙 채우고 식물 심기",
        detail: "위쪽 깔때기에 배양토와 작은 다육식물을 심으면 1인가구 맞춤 미니 화분 완성!",
        choreo: { gesture: "open", handPos: [0.52, 0.62, 0.32], handRot: [-0.28, -0.4, 0.24], water: 0, deform: 0, detach: 1, actionLabel: "다육식물 심기 완성" },
        autoShot: { position: [1.95, 2.35, 2.55], target: [0, 0.22, 0], fov: 33 },
        midShot: { position: [-0.85, 2.1, 2.75], target: [0, 0.15, 0], fov: 33 },
      },
    ],
  },
  {
    id: "carton_organizer",
    title: "우유팩 데스크 정리함",
    material: "1L 우유팩 2개",
    duration: "약 12분",
    tools: "가위 · 크라프트지 · 양면테이프",
    steps: [
      {
        title: "헹궈서 높이 다르게 자르기",
        detail: "깨끗이 헹궈 말린 우유팩 2개를 펜용(높게)과 메모·가위용(낮게)으로 잘라요.",
        choreo: { gesture: "snip_cut", handPos: [0.72, 0.12, 0.38], handRot: [0.12, -0.58, 0.35], water: 0.65, deform: 0, detach: 0, actionLabel: "세척 · 높이 재단" },
        autoShot: { position: [2.85, 1.55, 3.05], target: [0, -0.08, 0], fov: 34 },
        midShot: { position: [2.4, 2.15, 2.75], target: [0, 0.05, 0], fov: 33 },
      },
      {
        title: "모서리 접어 보강하기",
        detail: "잘린 윗단을 손끝으로 안쪽으로 접고 테두리 띠를 두르면 탄탄해져요.",
        choreo: { gesture: "fold_crease", handPos: [0.36, 0.36, 0.42], handRot: [-0.42, -0.35, 0.24], water: 0, deform: 0.5, detach: 0.4, actionLabel: "모서리 접어 마감" },
        autoShot: { position: [1.48, 2.45, 2.05], target: [0, 0.14, 0], fov: 31 },
        midShot: { position: [2.15, 2.25, 2.55], target: [0, 0.08, 0], fov: 32 },
      },
      {
        title: "크라프트지 감싸 결합",
        detail: "두 칸을 나란히 붙이고 크라프트 종이로 감싸 깔끔한 책상 질감을 입혀요.",
        choreo: { gesture: "press_crush", handPos: [0.68, -0.18, 0.45], handRot: [0.05, -0.55, 0.3], water: 0, deform: 0.8, detach: 0.8, actionLabel: "크라프트지 감싸기" },
        autoShot: { position: [-2.35, 1.25, 2.6], target: [0, -0.14, 0], fov: 33 },
        midShot: { position: [-0.25, 2.1, 2.85], target: [0, -0.02, 0], fov: 32 },
      },
      {
        title: "문구류 수납 완성",
        detail: "연필·자·가위를 꽂아 쓰면 버려질 우유팩이 단정한 모듈 정리함으로 변신해요.",
        choreo: { gesture: "place_drop", handPos: [0.46, 0.64, 0.28], handRot: [-0.28, -0.45, 0.22], water: 0, deform: 1, detach: 1, actionLabel: "문구 수납 완성" },
        autoShot: { position: [2.15, 1.85, 2.75], target: [0, 0.12, 0], fov: 33 },
        midShot: { position: [0.45, 2.35, 2.75], target: [0, 0.1, 0], fov: 33 },
      },
    ],
  },
  {
    id: "can_lantern",
    title: "알루미늄 캔 별빛 랜턴",
    material: "깨끗한 355mL 음료 캔",
    duration: "약 15분",
    tools: "송곳 · 철사 · 미니 LED 티라이트",
    steps: [
      {
        title: "캔 세척 및 안전 마감",
        detail: "캔 안을 흐르는 물로 깨끗이 씻고 윗면을 매끈하게 정리해 손을 보호해요.",
        choreo: { gesture: "rinse_hold", handPos: [0.58, -0.14, 0.36], handRot: [0.18, -0.48, 0.38], water: 0.95, deform: 0, detach: 0, actionLabel: "캔 내부 물 세척" },
        autoShot: { position: [2.6, 1.48, 2.95], target: [0, -0.08, 0], fov: 34 },
        midShot: { position: [2.35, 1.95, 2.55], target: [0, 0.02, 0], fov: 32 },
      },
      {
        title: "별자리 구멍 패턴 뚫기",
        detail: "물을 얼려 넣은 상태에서 송곳으로 별빛 구멍을 뚫으면 캔이 찌그러지지 않아요.",
        choreo: { gesture: "pinch_peel", handPos: [0.64, -0.12, 0.42], handRot: [0.05, -0.62, 0.46], water: 0, deform: 0.4, detach: 0.5, actionLabel: "별자리 구멍 타공" },
        autoShot: { position: [1.65, 0.88, 1.98], target: [0, -0.18, 0], fov: 30 },
        midShot: { position: [2.2, 1.25, 2.45], target: [0, -0.14, 0], fov: 31 },
      },
      {
        title: "철사 손잡이 연결",
        detail: "양쪽 윗단에 작은 구멍 2개를 내어 철사 손잡이 아치를 걸어 줘요.",
        choreo: { gesture: "twist_cap", handPos: [0.42, 0.56, 0.34], handRot: [-0.32, -0.38, 0.25], water: 0, deform: 0.7, detach: 0.8, actionLabel: "철사 손잡이 연결" },
        autoShot: { position: [0.12, 3.65, 1.65], target: [0, 0.12, 0], fov: 32 },
        midShot: { position: [1.35, 2.55, 2.25], target: [0, 0.18, 0], fov: 32 },
      },
      {
        title: "LED 티라이트 점등",
        detail: "불 대신 안전한 건전지 LED 티라이트를 넣으면 은은한 별빛 무드등 완성!",
        choreo: { gesture: "open", handPos: [0.68, 0.22, 0.32], handRot: [0.1, -0.5, 0.24], water: 0, deform: 1, detach: 1, actionLabel: "LED 별빛 점등" },
        autoShot: { position: [-2.15, 0.55, 2.5], target: [0, -0.12, 0], fov: 32 },
        midShot: { position: [-0.65, 1.85, 2.75], target: [0, -0.05, 0], fov: 32 },
      },
    ],
  },
];

export const UpcycleCraft3D: React.FC = () => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const studioRef = useRef<StudioController | null>(null);
  const craftRef = useRef<CraftHandle | null>(null);

  const [craftId, setCraftId] = useState<CraftId>("pet_planter");
  const [stepIdx, setStepIdx] = useState(0);
  const [phaseHud, setPhaseHud] = useState(CRAFTS[0].steps[0].choreo.actionLabel);
  const [predictingMid, setPredictingMid] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);

  const craft = CRAFTS.find((c) => c.id === craftId) ?? CRAFTS[0];
  const curStep = craft.steps[stepIdx] ?? craft.steps[0];

  const [handMode, setHandMode] = useState<HandDisplayMode>("auto");
  const handModeRef = useRef<HandDisplayMode>("auto");
  handModeRef.current = handMode;
  const cycleHandMode = () =>
    setHandMode((m) => (m === "auto" ? "ghost" : m === "ghost" ? "hidden" : "auto"));

  const craftSpecRef = useRef(craft);
  const stepRef = useRef(0);
  const prevStepRef = useRef(0);
  const transRef = useRef(1);
  craftSpecRef.current = craft;
  stepRef.current = stepIdx;

  const goStep = useCallback((nextRaw: number) => {
    const c = craftSpecRef.current;
    const next = ((nextRaw % c.steps.length) + c.steps.length) % c.steps.length;
    const prevIdx = stepRef.current;
    prevStepRef.current = prevIdx;
    stepRef.current = next;
    transRef.current = 0.08;
    setStepIdx(next);
    setPredictingMid(true);
    setPhaseHud(`중간 동작 예측 · ${c.steps[prevIdx].choreo.actionLabel} → ${c.steps[next].choreo.actionLabel}`);
    const nextSpec = c.steps[next];
    studioRef.current?.setAutoRotate(next === c.steps.length - 1);
    studioRef.current?.setShotViaMidpoint(nextSpec.midShot, nextSpec.autoShot, 1.12);
  }, []);

  const advanceRef = useRef<() => void>(() => {});
  advanceRef.current = () => goStep(stepRef.current + 1);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    let lastMid = false;
    let lastLabel = "";
    const studio = createStudioContext(el, {
      fov: 34,
      initialShot: CRAFTS[0].steps[0].autoShot,
      autoRotate: false,
      autoRotateSpeed: 0.28,
      enableZoom: true,
      minPolar: 0.14,
      maxPolar: Math.PI * 0.49,
      onTap: () => advanceRef.current(),
      onFrame: (elapsed, dt) => {
        if (transRef.current < 1) {
          transRef.current = Math.min(1, transRef.current + dt * 0.88);
        }
        const c = craftSpecRef.current;
        const fromC = c.steps[prevStepRef.current]?.choreo ?? c.steps[0].choreo;
        const toC = c.steps[stepRef.current]?.choreo ?? c.steps[0].choreo;
        const pred = predictMeanTransition(fromC, toC, transRef.current, elapsed);
        if (pred.isPredictingMid !== lastMid || pred.statusLabel !== lastLabel) {
          lastMid = pred.isPredictingMid;
          lastLabel = pred.statusLabel;
          setPredictingMid(pred.isPredictingMid);
          setPhaseHud(pred.statusLabel);
        }
        craftRef.current?.update(
          elapsed,
          stepRef.current,
          { ...pred.pose, displayMode: handModeRef.current },
          pred.water
        );
      },
    });
    if (!studio) {
      setWebglFailed(true);
      return;
    }
    studioRef.current = studio;

    const built = buildUpcycleCraft(craftId);
    studio.scene.add(built.group);
    craftRef.current = built;

    return () => {
      studio.dispose();
      studioRef.current = null;
      craftRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Swap craft geometry when craftId changes
  useEffect(() => {
    const studio = studioRef.current;
    if (!studio) return;
    if (craftRef.current) {
      studio.scene.remove(craftRef.current.group);
      disposeObject3D(craftRef.current.group);
    }
    const next = buildUpcycleCraft(craftId);
    studio.scene.add(next.group);
    craftRef.current = next;
    prevStepRef.current = 0;
    transRef.current = 1;
    setStepIdx(0);
    const spec = CRAFTS.find((c) => c.id === craftId) ?? CRAFTS[0];
    setPhaseHud(spec.steps[0].choreo.actionLabel);
    studio.setCinematicTour(false);
    studio.setAutoRotate(false);
    studio.setShot(spec.steps[0].autoShot);
  }, [craftId]);

  return (
    <section className="card stage-card" aria-label="3D 분리수거 공예 스튜디오">
      <div className="card-h">
        <div>
          <span className="eyebrow-tag">3D HAND-GUIDED CRAFT · AUTO CAMERA FLOW</span>
          <div style={{ marginTop: 2 }}>분리수거 공예품 3D 체험</div>
        </div>
        <span className="pill ok">{craft.duration}</span>
      </div>
      <p className="sub-text" style={{ marginBottom: 10 }}>
        3D 화면을 <b>클릭(탭)</b>하면 손의 작업 과정을 따라 중간 동작을 거쳐 다음 단계와 최적 카메라 구도로 자연스럽게 넘어가요.
      </p>

      <div className="chips" style={{ marginBottom: 10 }} role="tablist" aria-label="공예품 선택">
        {CRAFTS.map((c) => (
          <button
            key={c.id}
            type="button"
            role="tab"
            aria-selected={c.id === craftId}
            className={`chip${c.id === craftId ? " on" : ""}`}
            onClick={() => setCraftId(c.id)}
          >
            {c.title}
          </button>
        ))}
      </div>

      <div className="stage-viewport craft-stage-box tap-flow-stage">
        {webglFailed ? (
          <div className="stage-fallback">이 기기에서는 3D 공예 뷰어를 열 수 없어요.</div>
        ) : (
          <div ref={hostRef} className="stage-canvas" aria-label={`${craft.title} 3D 공예 캔버스 — 클릭 시 다음 과정·시점 이동`} />
        )}
        <div className="stage-hud-top">
          <span className={`hud-pill${predictingMid ? " mid-predict" : ""}`}>
            {predictingMid ? "✦ " : `${stepIdx + 1}/${craft.steps.length} · `}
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
            {handMode === "auto" ? "손: 은은하게" : handMode === "ghost" ? "손: 아주 연하게" : "손: 숨김"}
          </button>
        </div>
        <div className="stage-hud-bottom flow-pill-bar">
          <button
            type="button"
            className="hud-flow-cta"
            onClick={() => goStep(stepIdx + 1)}
          >
            <span>
              {stepIdx + 1 < craft.steps.length
                ? `다음 작업 · ${craft.steps[stepIdx + 1].title} →`
                : "완성품 회전 보기 · 처음부터 다시 ↻"}
            </span>
          </button>
        </div>
      </div>

      <div className="craft-meta-strip">
        <span><b>재료</b> {craft.material}</span>
        <span><b>도구</b> {craft.tools}</span>
      </div>

      <div className="craft-step-box">
        <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 4 }}>
          {stepIdx + 1}단계 · {curStep.title}
        </div>
        <p className="sub-text" style={{ margin: 0 }}>{curStep.detail}</p>
      </div>

      <div className="sb-nav" style={{ marginTop: 10 }}>
        <div className="sb-dots" role="group" aria-label="공예 단계 선택">
          {craft.steps.map((s, idx) => (
            <button
              key={s.title}
              type="button"
              className={`sb-dot${idx === stepIdx ? " on" : ""}`}
              aria-label={`${idx + 1}단계 ${s.title}`}
              aria-current={idx === stepIdx ? "step" : undefined}
              onClick={() => goStep(idx)}
            />
          ))}
        </div>
        <button
          type="button"
          className="btn sm pri"
          onClick={() => goStep(stepIdx + 1)}
        >
          {stepIdx === craft.steps.length - 1 ? "처음부터 다시 ↻" : "다음 과정 →"}
        </button>
      </div>
    </section>
  );
};

