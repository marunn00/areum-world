import React, { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { CATS } from "@/domain/kb";
import type { CategoryId } from "@/domain/schemas";
import {
  createStudioContext,
  disposeObject3D,
  makeBookPageTexture,
  type CameraShot,
  type StudioController,
} from "@/shared/three/studio";
import {
  buildEditorialBook,
  buildRecyclingSpecimen,
  type Book3DHandle,
  type SpecimenHandle,
  type SpecimenKind,
} from "@/shared/three/models";
import { predictMeanTransition, type HandDisplayMode, type StepChoreography } from "@/shared/three/handRig";

interface BookStepSpec {
  label: string;
  choreo: StepChoreography;
  shot: CameraShot;
  midShot: CameraShot;
}

interface BookChapter {
  num: string;
  cat: CategoryId;
  specimen: SpecimenKind;
  title: string;
  subtitle: string;
  accentHex: string;
  trap: string;
  steps: BookStepSpec[];
  metrics: Array<{ label: string; pct: number }>;
}

const CHAPTERS: BookChapter[] = [
  {
    num: "01",
    cat: "pet",
    specimen: "pet",
    title: "투명 페트병",
    subtitle: "무색 투명 PET · 단독 분리배출",
    accentHex: "#0d7377",
    trap: "색이 들어간 페트병이나 배달 컵은 일반 플라스틱으로 따로 버려요.",
    steps: [
      {
        label: "1단계 · 내용물을 비우고 흐르는 물로 가볍게 헹궈요",
        choreo: { gesture: "rinse_hold", handPos: [0.46, -0.18, 0.34], handRot: [0.2, -0.45, 0.42], water: 1, deform: 0.04, detach: 0, actionLabel: "물로 헹구기" },
        shot: { position: [2.25, 2.85, 3.65], target: [0.35, 0.72, 0.05], fov: 33 },
        midShot: { position: [2.7, 2.55, 3.1], target: [0.58, 0.95, 0.05], fov: 32 },
      },
      {
        label: "2단계 · 손끝으로 비닐 라벨을 잡고 자연스럽게 떼어내요",
        choreo: { gesture: "pinch_peel", handPos: [0.76, 0.02, 0.32], handRot: [0.1, -0.7, 0.58], water: 0, deform: 0.08, detach: 1, actionLabel: "라벨 떼어내기" },
        shot: { position: [1.98, 2.1, 3.05], target: [0.82, 0.9, 0.06], fov: 32 },
        midShot: { position: [2.45, 2.4, 3.2], target: [0.7, 0.92, 0.06], fov: 32 },
      },
      {
        label: "3단계 · 손으로 주름지게 찌그러뜨린 뒤 뚜껑을 닫아 배출해요",
        choreo: { gesture: "press_crush", handPos: [0.42, -0.02, 0.48], handRot: [-0.25, -0.3, 0.32], water: 0, deform: 0.95, detach: 1, actionLabel: "주름 압착 · 뚜껑 닫기" },
        shot: { position: [-0.45, 2.35, 3.45], target: [0.65, 0.88, 0.05], fov: 32 },
        midShot: { position: [0.95, 2.75, 3.45], target: [0.7, 0.95, 0.06], fov: 32 },
      },
    ],
    metrics: [
      { label: "재활용 재생률", pct: 86 },
      { label: "라벨 제거 중요도", pct: 95 },
      { label: "부피 절감 효과", pct: 74 },
    ],
  },
  {
    num: "02",
    cat: "carton",
    specimen: "carton",
    title: "종이팩 · 우유팩",
    subtitle: "살균팩 · 멸균팩 전용 배출",
    accentHex: "#1d836a",
    trap: "일반 종이류와 섞이면 재활용이 어려워요. 종이팩 전용함으로 보내요.",
    steps: [
      {
        label: "1단계 · 남은 우유를 비우고 흐르는 물로 안쪽을 헹궈요",
        choreo: { gesture: "rinse_hold", handPos: [0.48, -0.15, 0.36], handRot: [0.15, -0.42, 0.36], water: 1, deform: 0.04, detach: 0, actionLabel: "내부 물 세척" },
        shot: { position: [2.2, 2.9, 3.6], target: [0.42, 0.78, 0.05], fov: 33 },
        midShot: { position: [2.6, 2.4, 3.0], target: [0.65, 0.92, 0.05], fov: 32 },
      },
      {
        label: "2단계 · 접힌 선을 따라 손바닥으로 납작하게 눌러 펼쳐요",
        choreo: { gesture: "fold_crease", handPos: [0.36, 0.14, 0.52], handRot: [-0.35, -0.25, 0.2], water: 0, deform: 0.92, detach: 0.2, actionLabel: "주름선 따라 접기" },
        shot: { position: [1.55, 2.05, 2.65], target: [0.85, 1.02, 0.05], fov: 30 },
        midShot: { position: [2.1, 2.55, 3.15], target: [0.7, 0.95, 0.05], fov: 31 },
      },
      {
        label: "3단계 · 물기를 말린 뒤 종이팩 전용 수거함으로 배출해요",
        choreo: { gesture: "place_drop", handPos: [0.54, 0.34, 0.38], handRot: [0.22, -0.4, 0.24], water: 0, deform: 0.95, detach: 0.2, actionLabel: "건조 · 전용함 배출" },
        shot: { position: [0.15, 3.9, 2.45], target: [0.32, 0.45, 0.05], fov: 34 },
        midShot: { position: [1.1, 3.3, 2.9], target: [0.55, 0.72, 0.05], fov: 32 },
      },
    ],
    metrics: [
      { label: "고급 펄프 회수", pct: 92 },
      { label: "세척·건조 필수", pct: 88 },
      { label: "종이류 혼입 주의", pct: 96 },
    ],
  },
  {
    num: "03",
    cat: "can",
    specimen: "can",
    title: "알루미늄 캔",
    subtitle: "금속 캔 · 무한 재생 자원",
    accentHex: "#0f766e",
    trap: "담배꽁초·이물질이 들어간 캔은 선별장에서 탈락해요.",
    steps: [
      {
        label: "1단계 · 음료를 비우고 흐르는 물로 안을 가볍게 씻어내요",
        choreo: { gesture: "rinse_hold", handPos: [0.46, -0.1, 0.36], handRot: [0.2, -0.5, 0.38], water: 1, deform: 0.03, detach: 0, actionLabel: "물로 헹구기" },
        shot: { position: [2.25, 2.8, 3.6], target: [0.42, 0.76, 0.05], fov: 33 },
        midShot: { position: [2.5, 2.2, 2.9], target: [0.65, 0.95, 0.05], fov: 31 },
      },
      {
        label: "2단계 · 플라스틱 뚜껑이 있으면 떼고 캔 옆면을 눌러 주름지게 압착해요",
        choreo: { gesture: "press_crush", handPos: [0.44, 0.0, 0.44], handRot: [-0.2, -0.35, 0.32], water: 0, deform: 0.92, detach: 0.5, actionLabel: "손으로 눌러 압착" },
        shot: { position: [1.52, 1.78, 2.48], target: [0.88, 1.0, 0.06], fov: 30 },
        midShot: { position: [2.1, 2.2, 2.95], target: [0.7, 0.92, 0.06], fov: 31 },
      },
      {
        label: "3단계 · 납작해진 캔을 캔·고철 전용 수거함에 넣어요",
        choreo: { gesture: "place_drop", handPos: [0.55, 0.32, 0.32], handRot: [0.18, -0.45, 0.25], water: 0, deform: 0.96, detach: 0.5, actionLabel: "캔 전용함 배출" },
        shot: { position: [-0.35, 2.55, 3.45], target: [0.55, 0.75, 0.05], fov: 33 },
        midShot: { position: [0.85, 2.75, 3.1], target: [0.72, 0.9, 0.05], fov: 32 },
      },
    ],
    metrics: [
      { label: "에너지 절감률", pct: 95 },
      { label: "이물질 주의도", pct: 82 },
      { label: "반복 재생 가능", pct: 100 },
    ],
  },
  {
    num: "04",
    cat: "glass",
    specimen: "glass",
    title: "유리병",
    subtitle: "온전한 병류 · 뚜껑 분리",
    accentHex: "#157a6e",
    trap: "깨진 유리·거울·도자기·내열유리는 종량제(불연성)로 버려야 해요.",
    steps: [
      {
        label: "1단계 · 손목으로 금속·플라스틱 뚜껑을 돌려 분리해요",
        choreo: { gesture: "twist_cap", handPos: [0.22, 0.88, 0.26], handRot: [-0.35, -0.3, 0.28], water: 0, deform: 0, detach: 0.9, actionLabel: "뚜껑 돌려 열기" },
        shot: { position: [1.75, 2.05, 2.6], target: [0.86, 1.22, 0.05], fov: 30 },
        midShot: { position: [2.25, 2.45, 3.15], target: [0.68, 1.05, 0.05], fov: 32 },
      },
      {
        label: "2단계 · 뚜껑을 뺀 병 안을 흐르는 물로 깨끗이 헹궈요",
        choreo: { gesture: "rinse_hold", handPos: [0.46, -0.14, 0.34], handRot: [0.18, -0.46, 0.36], water: 1, deform: 0, detach: 1, actionLabel: "병 내부 헹구기" },
        shot: { position: [2.3, 2.85, 3.55], target: [0.45, 0.82, 0.05], fov: 33 },
        midShot: { position: [2.4, 2.35, 3.05], target: [0.65, 1.02, 0.05], fov: 31 },
      },
      {
        label: "3단계 · 깨지지 않게 세워 보증금 반환 또는 유리병함에 배출해요",
        choreo: { gesture: "place_drop", handPos: [0.54, 0.22, 0.34], handRot: [0.15, -0.4, 0.24], water: 0, deform: 0, detach: 1, actionLabel: "파손 주의 배출" },
        shot: { position: [0.15, 3.55, 2.85], target: [0.42, 0.62, 0.05], fov: 33 },
        midShot: { position: [1.25, 3.15, 3.25], target: [0.55, 0.85, 0.05], fov: 32 },
      },
    ],
    metrics: [
      { label: "세척·뚜껑 분리", pct: 88 },
      { label: "파손 금지 중요", pct: 94 },
      { label: "재사용 가능성", pct: 80 },
    ],
  },
  {
    num: "05",
    cat: "paper",
    specimen: "box",
    title: "골판지 택배상자",
    subtitle: "테이프·송장 완전 제거",
    accentHex: "#3a7d6c",
    trap: "비닐 테이프와 개인정보 송장이 붙어 있으면 펄프 회수가 떨어져요.",
    steps: [
      {
        label: "1단계 · 손끝으로 비닐 테이프와 운송장 스티커를 깔끔히 떼어요",
        choreo: { gesture: "pinch_peel", handPos: [0.42, 0.56, 0.28], handRot: [-0.45, -0.35, 0.42], water: 0, deform: 0, detach: 1, actionLabel: "테이프·송장 제거" },
        shot: { position: [1.85, 2.25, 2.75], target: [0.85, 1.02, 0.06], fov: 31 },
        midShot: { position: [2.35, 2.6, 3.25], target: [0.65, 0.9, 0.06], fov: 32 },
      },
      {
        label: "2단계 · 상자를 펼쳐 손바닥으로 납작하게 눌러 접어요",
        choreo: { gesture: "fold_crease", handPos: [0.22, 0.32, 0.44], handRot: [-0.55, -0.2, 0.16], water: 0, deform: 0.95, detach: 1, actionLabel: "납작하게 접기" },
        shot: { position: [-0.35, 2.4, 3.45], target: [0.58, 0.78, 0.06], fov: 32 },
        midShot: { position: [0.95, 2.75, 3.2], target: [0.7, 0.9, 0.06], fov: 31 },
      },
      {
        label: "3단계 · 비에 젖지 않게 묶어서 종이류로 배출해요",
        choreo: { gesture: "place_drop", handPos: [0.56, 0.26, 0.32], handRot: [0.12, -0.4, 0.22], water: 0, deform: 0.95, detach: 1, actionLabel: "건조·묶음 배출" },
        shot: { position: [0.15, 3.9, 2.4], target: [0.35, 0.45, 0.05], fov: 34 },
        midShot: { position: [0.85, 3.3, 2.95], target: [0.5, 0.65, 0.05], fov: 33 },
      },
    ],
    metrics: [
      { label: "테이프 제거 필수", pct: 94 },
      { label: "건조 보관 중요", pct: 86 },
      { label: "부피 절감 효과", pct: 90 },
    ],
  },
  {
    num: "06",
    cat: "special",
    specimen: "special",
    title: "폐건전지 · 전용함",
    subtitle: "유해·중금속 분리 안전 수거",
    accentHex: "#115e59",
    trap: "종량제 봉투에 버리면 매립·소각 중 화재와 토양 오염을 일으켜요.",
    steps: [
      {
        label: "1단계 · 단자에 녹이 슬지 않게 건전지를 따로 모아 둬요",
        choreo: { gesture: "open", handPos: [0.55, 0.22, 0.36], handRot: [0.15, -0.45, 0.32], water: 0, deform: 0, detach: 0, actionLabel: "건조 보관 모으기" },
        shot: { position: [2.25, 2.75, 3.55], target: [0.48, 0.78, 0.05], fov: 33 },
        midShot: { position: [2.5, 2.35, 3.0], target: [0.68, 0.92, 0.05], fov: 32 },
      },
      {
        label: "2단계 · 외출 시 주민센터·아파트 전용수거함에 안전하게 넣어요",
        choreo: { gesture: "place_drop", handPos: [0.32, 0.48, 0.3], handRot: [-0.3, -0.35, 0.25], water: 0, deform: 0, detach: 1, actionLabel: "전용수거함 투입" },
        shot: { position: [1.62, 1.9, 2.55], target: [0.85, 0.98, 0.05], fov: 30 },
        midShot: { position: [2.1, 2.3, 3.0], target: [0.7, 0.9, 0.05], fov: 31 },
      },
      {
        label: "3단계 · 보조배터리·폐의약품도 각각 전용 경로로 배출해요",
        choreo: { gesture: "open", handPos: [0.58, 0.28, 0.36], handRot: [0.1, -0.4, 0.2], water: 0, deform: 0, detach: 1, actionLabel: "전용 경로 확인" },
        shot: { position: [0.1, 3.85, 2.45], target: [0.32, 0.45, 0.05], fov: 34 },
        midShot: { position: [1.0, 3.2, 2.95], target: [0.55, 0.72, 0.05], fov: 32 },
      },
    ],
    metrics: [
      { label: "화재 예방 효과", pct: 98 },
      { label: "희소금속 회수", pct: 85 },
      { label: "전용함 이용 필수", pct: 100 },
    ],
  },
];

export const RecyclingBook3D: React.FC = () => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const studioRef = useRef<StudioController | null>(null);
  const bookRef = useRef<Book3DHandle | null>(null);
  const specimenRef = useRef<SpecimenHandle | null>(null);
  const specimenAnchorRef = useRef<THREE.Group | null>(null);
  const flipStateRef = useRef<{ progress: number; dir: 1 | -1; active: boolean }>({ progress: 0, dir: 1, active: false });

  const [chapterIdx, setChapterIdx] = useState(0);
  const [stepIdx, setStepIdx] = useState(0);
  const [exploded, setExploded] = useState(false);
  const [phaseHud, setPhaseHud] = useState(CHAPTERS[0].steps[0].choreo.actionLabel);
  const [predictingMid, setPredictingMid] = useState(false);
  const [handMode, setHandMode] = useState<HandDisplayMode>("auto");
  const [webglFailed, setWebglFailed] = useState(false);

  const chapterRef = useRef(CHAPTERS[0]);
  const stepRef = useRef(0);
  const prevStepRef = useRef(0);
  const transProgressRef = useRef(1);
  const explodedRef = useRef(false);
  const handModeRef = useRef<HandDisplayMode>("auto");

  chapterRef.current = CHAPTERS[chapterIdx];
  stepRef.current = stepIdx;
  explodedRef.current = exploded;
  handModeRef.current = handMode;

  const cycleHandMode = () =>
    setHandMode((m) => (m === "auto" ? "ghost" : m === "ghost" ? "hidden" : "auto"));

  const chapter = CHAPTERS[chapterIdx];
  const catMeta = CATS[chapter.cat];

  const transitionToStep = useCallback((nextIdx: number, ch: BookChapter) => {
    const safeNext = (nextIdx + ch.steps.length) % ch.steps.length;
    const prevIdx = stepRef.current;
    prevStepRef.current = prevIdx;
    stepRef.current = safeNext;
    transProgressRef.current = 0.08;
    setExploded(false);
    setStepIdx(safeNext);
    setPredictingMid(true);
    setPhaseHud(`중간 동작 예측 · ${ch.steps[prevIdx].choreo.actionLabel} → ${ch.steps[safeNext].choreo.actionLabel}`);
    const nextStep = ch.steps[safeNext];
    studioRef.current?.setShotViaMidpoint(nextStep.midShot, nextStep.shot, 1.08);
  }, []);

  const advanceRef = useRef<() => void>(() => {});
  advanceRef.current = () => {
    const ch = chapterRef.current;
    const next = (stepRef.current + 1) % ch.steps.length;
    transitionToStep(next, ch);
  };

  // Mount WebGL scene once
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    let lastMidFlag = false;
    let lastLabel = "";

    const studio = createStudioContext(el, {
      fov: 33,
      initialShot: CHAPTERS[0].steps[0].shot,
      autoRotate: false,
      enableZoom: false,
      minPolar: 0.18,
      maxPolar: Math.PI * 0.46,
      onTap: () => advanceRef.current(),
      onFrame: (elapsed, dt) => {
        if (flipStateRef.current.active) {
          flipStateRef.current.progress = Math.min(1, flipStateRef.current.progress + dt * 2.1);
          bookRef.current?.setFlipProgress(flipStateRef.current.progress, flipStateRef.current.dir);
          if (flipStateRef.current.progress >= 1) {
            flipStateRef.current.active = false;
            bookRef.current?.setFlipProgress(0, 1);
          }
        }
        if (transProgressRef.current < 1) {
          transProgressRef.current = Math.min(1, transProgressRef.current + dt * 0.92);
        }

        const ch = chapterRef.current;
        const fromChoreo = ch.steps[prevStepRef.current]?.choreo ?? ch.steps[0].choreo;
        const toChoreo = ch.steps[stepRef.current]?.choreo ?? ch.steps[0].choreo;
        const predicted = predictMeanTransition(fromChoreo, toChoreo, transProgressRef.current, elapsed);

        if (predicted.isPredictingMid !== lastMidFlag || predicted.statusLabel !== lastLabel) {
          lastMidFlag = predicted.isPredictingMid;
          lastLabel = predicted.statusLabel;
          setPredictingMid(predicted.isPredictingMid);
          setPhaseHud(predicted.statusLabel);
        }

        if (specimenAnchorRef.current) {
          specimenAnchorRef.current.position.y = 1.1 + Math.sin(elapsed * 1.9) * 0.055;
          specimenAnchorRef.current.rotation.y = Math.sin(elapsed * 0.45) * 0.24;
        }
        specimenRef.current?.update(elapsed, stepRef.current, explodedRef.current, {
          water: predicted.water,
          deform: predicted.deform,
          detach: predicted.detach,
          handPose: { ...predicted.pose, displayMode: handModeRef.current },
        });
      },
    });

    if (!studio) {
      setWebglFailed(true);
      return;
    }
    studioRef.current = studio;

    const leftTex = makeBookPageTexture({
      side: "left",
      chapterNum: CHAPTERS[0].num,
      title: CHAPTERS[0].title,
      subtitle: CHAPTERS[0].subtitle,
      accentHex: CHAPTERS[0].accentHex,
      metrics: CHAPTERS[0].metrics,
      footer: "아름다운 세상 · 공식 분리배출 도감",
    });
    const rightTex = makeBookPageTexture({
      side: "right",
      chapterNum: CHAPTERS[0].num,
      title: "손 동작 · 3D 시연",
      subtitle: "화면을 탭하면 다음 과정으로 시점이 이동해요",
      accentHex: CHAPTERS[0].accentHex,
      metrics: CHAPTERS[0].metrics,
      footer: "Interactive 3D Field Atlas",
    });

    const book = buildEditorialBook(leftTex, rightTex);
    book.group.rotation.y = -0.16;
    studio.scene.add(book.group);
    bookRef.current = book;

    const anchor = new THREE.Group();
    anchor.position.set(0.92, 1.1, 0.06);
    book.group.add(anchor);
    specimenAnchorRef.current = anchor;

    const sp = buildRecyclingSpecimen(CHAPTERS[0].specimen, { complexScene: true });
    sp.group.scale.setScalar(0.84);
    anchor.add(sp.group);
    specimenRef.current = sp;

    return () => {
      studio.dispose();
      studioRef.current = null;
      bookRef.current = null;
      specimenRef.current = null;
      specimenAnchorRef.current = null;
    };
  }, []);

  // Swap book spread texture + floating 3D specimen on chapter change
  useEffect(() => {
    const book = bookRef.current;
    const anchor = specimenAnchorRef.current;
    if (!book || !anchor) return;

    const oldLeft = book.leftPageMat.map;
    const oldRight = book.rightPageMat.map;
    book.leftPageMat.map = makeBookPageTexture({
      side: "left",
      chapterNum: chapter.num,
      title: chapter.title,
      subtitle: chapter.subtitle,
      accentHex: chapter.accentHex,
      metrics: chapter.metrics,
      footer: "아름다운 세상 · 공식 분리배출 도감",
    });
    book.rightPageMat.map = makeBookPageTexture({
      side: "right",
      chapterNum: chapter.num,
      title: "손 동작 · 3D 시연",
      subtitle: chapter.subtitle,
      accentHex: chapter.accentHex,
      metrics: chapter.metrics,
      footer: "Interactive 3D Field Atlas",
    });
    book.leftPageMat.needsUpdate = true;
    book.rightPageMat.needsUpdate = true;
    oldLeft?.dispose();
    oldRight?.dispose();

    if (specimenRef.current) {
      anchor.remove(specimenRef.current.group);
      disposeObject3D(specimenRef.current.group);
    }
    const nextSp = buildRecyclingSpecimen(chapter.specimen, { complexScene: true });
    nextSp.group.scale.setScalar(0.84);
    anchor.add(nextSp.group);
    specimenRef.current = nextSp;
    prevStepRef.current = 0;
    transProgressRef.current = 1;
    setPhaseHud(chapter.steps[0].choreo.actionLabel);
    studioRef.current?.setShot(chapter.steps[0].shot);
  }, [chapter]);

  const turnPage = (nextIdx: number) => {
    const clamped = (nextIdx + CHAPTERS.length) % CHAPTERS.length;
    const dir: 1 | -1 = clamped >= chapterIdx ? 1 : -1;
    flipStateRef.current = { progress: 0.02, dir, active: true };
    setChapterIdx(clamped);
    setStepIdx(0);
    setExploded(false);
  };

  return (
    <section className="card stage-card book-atlas-card" aria-label="입체 분리배출 도감 북">
      <div className="card-h">
        <div>
          <span className="eyebrow-tag">3D HAND-GUIDED ATLAS · {chapter.num}/{String(CHAPTERS.length).padStart(2, "0")}</span>
          <div style={{ marginTop: 2 }}>분리배출 입체 도감 북</div>
        </div>
        <button
          type="button"
          className={`btn sm${exploded ? " pri" : ""}`}
          aria-pressed={exploded}
          onClick={() => setExploded((v) => !v)}
        >
          {exploded ? "손 시연 보기" : "구조 분해"}
        </button>
      </div>
      <p className="sub-text" style={{ marginBottom: 10 }}>
        3D 화면을 <b>클릭(탭)</b>하면 손이 다음 분리수거 동작(헹굼·라벨·압착)으로 이어지며 시점이 자동으로 따라가요.
      </p>

      <div className="stage-viewport book-stage-box tap-flow-stage">
        {webglFailed ? (
          <div className="stage-fallback">이 기기에서는 3D 화면을 열 수 없어요. 아래 공식 도감 설명을 확인해 주세요.</div>
        ) : (
          <div ref={hostRef} className="stage-canvas" aria-label={`${chapter.title} 3D 팝업 도감 캔버스 — 클릭 시 다음 과정으로 이동`} />
        )}
        <div className="stage-hud-top">
          <span className={`hud-pill${predictingMid ? " mid-predict" : ""}`}>
            {predictingMid ? "✦ " : `${stepIdx + 1}/${chapter.steps.length} · `}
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
            onClick={() => transitionToStep(stepIdx + 1, chapter)}
          >
            <span>{stepIdx + 1 < chapter.steps.length ? "다음 손 동작 · 시점 이동 →" : "처음 동작부터 다시 보기 ↻"}</span>
          </button>
        </div>
      </div>

      {/* Tactile paper-textured spread panel synchronized with 3D book */}
      <div className="book-spread-sheet">
        <div className="book-page-head">
          <div>
            <div className="book-chapter-title">{chapter.title}</div>
            <div className="tiny" style={{ margin: 0 }}>{catMeta.mark}</div>
          </div>
          <div className="row nowrap" style={{ gap: 6 }}>
            <button
              type="button"
              className="btn sm"
              aria-label="이전 페이지"
              onClick={() => turnPage(chapterIdx - 1)}
            >
              ← 이전 장
            </button>
            <button
              type="button"
              className="btn sm pri"
              aria-label="다음 페이지"
              onClick={() => turnPage(chapterIdx + 1)}
            >
              다음 장 →
            </button>
          </div>
        </div>

        <div className="book-steps-rail" role="tablist" aria-label="분리배출 단계">
          {chapter.steps.map((st, idx) => (
            <button
              key={st.label}
              type="button"
              role="tab"
              aria-selected={stepIdx === idx}
              className={`book-step-item${stepIdx === idx ? " on" : ""}`}
              onClick={() => transitionToStep(idx, chapter)}
            >
              <span className="book-step-num">{idx + 1}</span>
              <span>{st.label.replace(/^\d단계\s*·\s*/, "")}</span>
            </button>
          ))}
        </div>

        <div className="book-trap-note">
          <b>헷갈리기 쉬운 점</b> · {chapter.trap}
        </div>

        <div className="book-ref-strip">
          <span className="tiny" style={{ margin: 0, fontWeight: 700 }}>공식 지침 원문</span>
          <div className="row" style={{ gap: 8, marginTop: 4 }}>
            {catMeta.officialRefs.map((ref) => (
              <a
                key={ref.url}
                className="book-ref-link"
                href={ref.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {ref.org} · {ref.label} ↗
              </a>
            ))}
          </div>
        </div>

        <div className="book-chapter-dots" aria-label="도감 챕터 빠른 이동">
          {CHAPTERS.map((ch, idx) => (
            <button
              key={ch.num}
              type="button"
              className={`chip${idx === chapterIdx ? " on" : ""}`}
              onClick={() => turnPage(idx)}
            >
              {ch.num} {ch.title}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
};

