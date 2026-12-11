import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RegionalRuleRecord } from "@/domain/kb";
import type { UserPrefs } from "@/domain/schemas";
import {
  buildCadastralBuildings,
  HOUSING_PRESETS,
  type HousingPresetId,
  type RegionSpatialData,
} from "@/domain/localDropoff";
import {
  createStudioContext,
  disposeObject3D,
  type CameraShot,
  type StudioController,
} from "@/shared/three/studio";
import { buildSpatialRuleMap, type SpatialRuleMapHandle } from "@/shared/three/cadastralMap3D";

const LAYER_SHOTS: Record<0 | 1 | 2, { shot: CameraShot; mid: CameraShot; scaleBadge: string }> = {
  0: {
    shot: { position: [0.35, 5.1, 5.1], target: [0, 0, -0.05], fov: 36 },
    mid: { position: [1.4, 4.8, 4.6], target: [0, 0.1, 0], fov: 36 },
    scaleBadge: "전국 광역 · 약 450km",
  },
  1: {
    shot: { position: [2.5, 3.15, 3.55], target: [0, 0.05, 0], fov: 34 },
    mid: { position: [1.5, 4.1, 4.1], target: [0, 0.08, 0], fov: 35 },
    scaleBadge: "시군구 생활권 · 약 2.5km",
  },
  2: {
    shot: { position: [2.75, 2.85, 3.75], target: [0, 0.58, 0], fov: 35 },
    mid: { position: [2.8, 3.3, 3.85], target: [0, 0.38, 0], fov: 35 },
    scaleBadge: "지적도 필지 블록 · 120m×120m",
  },
};

const dash = (v: string | undefined | null) => (v && v.trim() ? v : "정보 없음");

export const PublicRule3DStage: React.FC<{
  publicRule: RegionalRuleRecord | null;
  homeSchedule: UserPrefs["homeSchedule"];
  spatial: RegionSpatialData;
  housingPreset: HousingPresetId;
  onHousingPresetChange: (preset: HousingPresetId) => void;
  selectedDropoffId: string | null;
  forcedLayer?: 0 | 1 | 2 | null;
}> = ({
  publicRule,
  homeSchedule,
  spatial,
  housingPreset,
  onHousingPresetChange,
  selectedDropoffId,
  forcedLayer,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const studioRef = useRef<StudioController | null>(null);
  const mapRef = useRef<SpatialRuleMapHandle | null>(null);

  const defaultLayer: 0 | 1 | 2 = homeSchedule ? 2 : publicRule ? 1 : 0;
  const [activeLayer, setActiveLayer] = useState<0 | 1 | 2>(defaultLayer);

  const buildings = useMemo(
    () => buildCadastralBuildings(spatial.regionId, housingPreset),
    [spatial.regionId, housingPreset]
  );

  const stateRef = useRef({
    activeLayer,
    selectedDropoffId,
    hasSigungu: !!publicRule,
    hasHome: !!homeSchedule,
  });
  stateRef.current = {
    activeLayer,
    selectedDropoffId,
    hasSigungu: !!publicRule,
    hasHome: !!homeSchedule,
  };

  const focusLayer = useCallback((idx: 0 | 1 | 2) => {
    setActiveLayer(idx);
    const spec = LAYER_SHOTS[idx];
    studioRef.current?.setShotViaMidpoint(spec.mid, spec.shot, 0.95);
  }, []);

  const cycleLayerRef = useRef(() => {});
  cycleLayerRef.current = () => {
    const next = ((stateRef.current.activeLayer + 1) % 3) as 0 | 1 | 2;
    focusLayer(next);
  };

  useEffect(() => {
    if (forcedLayer !== null && forcedLayer !== undefined) {
      focusLayer(forcedLayer);
    }
  }, [forcedLayer, focusLayer]);

  useEffect(() => {
    const next: 0 | 1 | 2 = homeSchedule ? 2 : publicRule ? 1 : 0;
    focusLayer(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publicRule?.id, homeSchedule?.confirmedAt]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const studio = createStudioContext(el, {
      fov: 35,
      initialShot: LAYER_SHOTS[defaultLayer].shot,
      autoRotate: false,
      enableZoom: true,
      onTap: () => cycleLayerRef.current(),
      onFrame: (elapsed) => {
        const s = stateRef.current;
        mapRef.current?.update(elapsed, s.activeLayer, s.selectedDropoffId, s.hasSigungu, s.hasHome);
      },
    });
    if (!studio) return;
    studioRef.current = studio;

    const mapObj = buildSpatialRuleMap(spatial, buildings);
    studio.scene.add(mapObj.group);
    mapRef.current = mapObj;

    return () => {
      studio.dispose();
      studioRef.current = null;
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Rebuild 3D map geometry cleanly when selected region, dropoffs, or housing preset changes
  useEffect(() => {
    const studio = studioRef.current;
    if (!studio) return;
    if (mapRef.current) {
      studio.scene.remove(mapRef.current.group);
      disposeObject3D(mapRef.current.group);
    }
    const nextMap = buildSpatialRuleMap(spatial, buildings);
    studio.scene.add(nextMap.group);
    mapRef.current = nextMap;
  }, [spatial, buildings]);

  const homeBldg = buildings.find((b) => b.role === "home") ?? buildings[0];
  const presetMeta = HOUSING_PRESETS[housingPreset];
  const pickedDropoff =
    spatial.dropoffs.find((d) => d.id === selectedDropoffId) ?? spatial.dropoffs[0] ?? null;

  const layers: Array<{
    idx: 0 | 1 | 2;
    badge: string;
    title: string;
    active: boolean;
    summary: string;
    detail: string;
  }> = [
    {
      idx: 0,
      badge: "1층 · 전국 지도",
      title: "환경부 기본 분리배출 원칙 (전국 광역)",
      active: true,
      summary: "비우기 · 헹구기 · 라벨 제거 · 섞지 않기",
      detail: `한반도 전체에서 ${spatial.label} 위치(${spatial.lat.toFixed(2)}°N, ${spatial.lon.toFixed(2)}°E)를 비콘으로 표시해요. 탭하면 시군구로 확대돼요.`,
    },
    {
      idx: 1,
      badge: "2층 · 우리 시군구",
      title: publicRule ? `${publicRule.sido} ${publicRule.sigungu} 생활권 구역` : `${spatial.label} 생활권`,
      active: !!publicRule,
      summary: publicRule
        ? `재활용 ${dash(publicRule.recycleDay)} ${publicRule.recycleStart}~${publicRule.recycleEnd} · ${dash(publicRule.placeType)}`
        : "아래에서 우리 동네를 고르면 시군구 공공 규칙과 주변 거점이 올라와요.",
      detail: `${spatial.cadastralZone} · 주변 자원순환 거점 ${spatial.dropoffs.length}곳의 핀을 구역 지도에 띄웠어요.`,
    },
    {
      idx: 2,
      badge: "3층 · 우리 집 지적도 3D",
      title: homeSchedule ? `우리 집 지적도 블록 · ${homeBldg.floors}F (${homeBldg.heightM}m)` : `지적도 3D 모형 · ${presetMeta.label}`,
      active: !!homeSchedule,
      summary: homeSchedule
        ? `재활용 ${homeSchedule.recycleDays.join("·") || "매일"} ${homeSchedule.recycleTime} · ${pickedDropoff ? `${pickedDropoff.name} 도보 ${pickedDropoff.walkMin}분` : "수거 거점 연결"}`
        : `${presetMeta.desc} · 대지면적 약 ${homeBldg.lotAreaM2}m²`,
      detail: `지적도 필지 경계 위에 우리 집(${homeBldg.heightM}m)과 주변 건물 높이를 단순화해 3D로 배치하고, 선택한 수거 거점까지 동선을 표시해요.`,
    },
  ];

  const cur = layers[activeLayer];

  return (
    <section className="card stage-card" aria-label="3단계 공공 규칙 · 지적도 3D 공간 지도">
      <div className="card-h">
        <div>
          <span className="eyebrow-tag">3-SCALE SPATIAL RULE & CADASTRAL 3D</span>
          <div style={{ marginTop: 2 }}>공공 규칙 3층 입체 지도 · 지적도 건물</div>
        </div>
        <span className="pill ok">{LAYER_SHOTS[activeLayer].scaleBadge}</span>
      </div>
      <p className="sub-text" style={{ marginBottom: 10 }}>
        <b>1층 전국 지도 → 2층 시군구 구역 → 3층 우리 집 지적도 3D 건물</b> 순으로 화면을 탭하면 자연스럽게 확대·이동해요.
      </p>

      <div className="stage-viewport rule-stage-box rule-stage-tall">
        <div ref={hostRef} className="stage-canvas" aria-label="전국-시군구-지적도 3D 공간 지도" />
        <div className="stage-hud-top">
          <span className="hud-pill">{cur.badge}</span>
          <span className="hud-hint">탭: 다음 단계 확대 · 드래그: 회전</span>
        </div>
        <div className="stage-hud-bottom" role="tablist" aria-label="규칙 공간 단계 선택">
          {layers.map((l) => (
            <button
              key={l.idx}
              type="button"
              role="tab"
              aria-selected={activeLayer === l.idx}
              className={`hud-cam-btn${activeLayer === l.idx ? " on" : ""}`}
              onClick={() => focusLayer(l.idx)}
            >
              {l.idx + 1}층 {l.idx === 0 ? "전국 지도" : l.idx === 1 ? "시군구" : "우리 집 3D"}
            </button>
          ))}
        </div>
      </div>

      {/* Housing Cadastral Massing Preset Switcher (especially crisp in Layer 2) */}
      <div className="cadastral-preset-row" role="group" aria-label="우리 집 건물 유형 및 높이">
        {(Object.keys(HOUSING_PRESETS) as HousingPresetId[]).map((pid) => (
          <button
            key={pid}
            type="button"
            className={`chip${housingPreset === pid ? " on" : ""}`}
            aria-pressed={housingPreset === pid}
            onClick={() => {
              onHousingPresetChange(pid);
              if (activeLayer !== 2) focusLayer(2);
            }}
          >
            {HOUSING_PRESETS[pid].label}
          </button>
        ))}
      </div>

      <div className="rule-3d-readout" role="status" aria-live="polite">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <b style={{ fontSize: 14.5 }}>{cur.title}</b>
          <span className={`pill ${cur.active ? "ok" : "warn"}`}>{cur.active ? "적용 중" : "예시 미리보기"}</span>
        </div>
        <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--accent)", marginTop: 4 }}>{cur.summary}</div>
        <p className="tiny" style={{ margin: "4px 0 0" }}>{cur.detail}</p>
      </div>
    </section>
  );
};

