import React, { useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import type { CategoryId } from "@/domain/schemas";
import {
  CATS,
  CAT_LIST,
  MARK_QUICK_CHIPS,
  RECYCLABLE_DIRTY,
  buildBundleSortingPlan,
  getPartBreakdown,
  matchKB,
  type BundleItemInput,
} from "@/domain/kb";
import {
  captureCustomPileRegion,
  type PilePhotoSession,
  type PileRegionCapture,
} from "@/core/adapters/localVisionAdapter";
import { TOSS_SPRING, TossCard } from "@/shared/motion/toss";

export interface RegionAssignment {
  label: string;
  category: CategoryId | null;
  contaminated: boolean;
  compositeLocked: boolean;
  mark: string | null;
}

export interface BatchSaveItem {
  region: PileRegionCapture;
  assignment: RegionAssignment;
  effectiveCategory: CategoryId;
  contaminationApplied: boolean;
}

interface PileScannerCardProps {
  session: PilePhotoSession;
  applyPiiBlur: boolean;
  onSessionChange: (next: PilePhotoSession) => void;
  onClose: () => void;
  onSaveBatch: (items: BatchSaveItem[]) => Promise<void>;
}

const CLUTTER_BADGE: Record<PilePhotoSession["clutterLevel"], { text: string; cls: string }> = {
  single: { text: "단일 영역", cls: "ok" },
  multi: { text: "다중 품목", cls: "" },
  messy_pile: { text: "혼합 묶음 · 겹침 대응", cls: "warn" },
};

function defaultAssignmentFor(reg: PileRegionCapture): RegionAssignment {
  if (reg.matchedProductName) {
    const m = matchKB(reg.matchedProductName);
    return {
      label: reg.matchedProductName,
      category: m.entry?.cat ?? null,
      contaminated: false,
      compositeLocked: false,
      mark: null,
    };
  }
  return {
    label: reg.barcode ? `바코드 품목 (${reg.barcode})` : `영역 #${reg.index}`,
    category: null,
    contaminated: false,
    compositeLocked: false,
    mark: null,
  };
}

export const PileScannerCard: React.FC<PileScannerCardProps> = ({
  session,
  applyPiiBlur,
  onSessionChange,
  onClose,
  onSaveBatch,
}) => {
  const [selectedId, setSelectedId] = useState<string>(session.regions[0]?.id ?? "");
  const [assignments, setAssignments] = useState<Record<string, RegionAssignment>>(() => {
    const init: Record<string, RegionAssignment> = {};
    for (const r of session.regions) init[r.id] = defaultAssignmentFor(r);
    return init;
  });
  const [addMode, setAddMode] = useState(false);
  const [useEnhanced, setUseEnhanced] = useState(Boolean(session.enhancedPreviewUrl));
  const [maskPiiOverlay, setMaskPiiOverlay] = useState(applyPiiBlur);
  const [showGaussian, setShowGaussian] = useState(true);
  const [nameInput, setNameInput] = useState("");
  const [saving, setSaving] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);

  const selectedRegion =
    session.regions.find((r) => r.id === selectedId) ?? session.regions[0] ?? null;

  const selectedAssign: RegionAssignment = selectedRegion
    ? assignments[selectedRegion.id] ?? defaultAssignmentFor(selectedRegion)
    : { label: "", category: null, contaminated: false, compositeLocked: false, mark: null };

  function updateAssignment(regId: string, patch: Partial<RegionAssignment>) {
    setAssignments((prev) => {
      const reg = session.regions.find((r) => r.id === regId);
      const base = prev[regId] ?? (reg ? defaultAssignmentFor(reg) : { label: "", category: null, contaminated: false, compositeLocked: false, mark: null });
      return { ...prev, [regId]: { ...base, ...patch } };
    });
  }

  function selectRegion(reg: PileRegionCapture) {
    setSelectedId(reg.id);
    const cur = assignments[reg.id] ?? defaultAssignmentFor(reg);
    setNameInput(cur.label.startsWith("영역 #") ? "" : cur.label);
  }

  async function handleStageClick(e: React.MouseEvent<HTMLDivElement>) {
    if (!addMode || !stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const cx = (e.clientX - rect.left) / rect.width;
    const cy = (e.clientY - rect.top) / rect.height;
    const bw = 0.24;
    const bh = 0.24;
    const x = Math.max(0, Math.min(1 - bw, cx - bw / 2));
    const y = Math.max(0, Math.min(1 - bh, cy - bh / 2));
    const nextIdx = session.regions.reduce((m, r) => Math.max(m, r.index), 0) + 1;

    const customReg = await captureCustomPileRegion(
      session,
      { x: Number(x.toFixed(4)), y: Number(y.toFixed(4)), w: bw, h: bh },
      nextIdx,
      maskPiiOverlay
    );
    const nextRegions = [...session.regions, customReg];
    onSessionChange({
      ...session,
      regions: nextRegions,
      clutterLevel: nextRegions.length >= 3 ? "messy_pile" : nextRegions.length === 2 ? "multi" : "single",
    });
    setAssignments((prev) => ({ ...prev, [customReg.id]: defaultAssignmentFor(customReg) }));
    setSelectedId(customReg.id);
    setNameInput("");
    setAddMode(false);
  }

  function removeRegion(regId: string) {
    if (session.regions.length <= 1) return;
    const nextRegions = session.regions.filter((r) => r.id !== regId);
    onSessionChange({ ...session, regions: nextRegions });
    if (selectedId === regId) {
      setSelectedId(nextRegions[0]?.id ?? "");
    }
  }

  function applyQuickName(raw: string) {
    if (!selectedRegion) return;
    const text = raw.trim();
    if (!text) return;
    const m = matchKB(text);
    updateAssignment(selectedRegion.id, {
      label: m.entry ? m.entry.item : text,
      category: m.entry ? m.entry.cat : selectedAssign.category,
    });
  }

  const bundleInputs: BundleItemInput[] = useMemo(
    () =>
      session.regions.map((r) => {
        const a = assignments[r.id] ?? defaultAssignmentFor(r);
        return {
          id: r.id,
          label: a.label,
          category: a.category,
          contaminated: a.contaminated,
          compositeLocked: a.compositeLocked,
          mark: a.mark,
          stainSuspected: r.cues.stainSuspected,
        };
      }),
    [session.regions, assignments]
  );

  const plan = useMemo(() => buildBundleSortingPlan(bundleInputs), [bundleInputs]);

  const nextUnassigned = useMemo(() => {
    return session.regions.find((r) => {
      if (r.id === selectedRegion?.id) return false;
      const a = assignments[r.id];
      return !a?.category;
    });
  }, [session.regions, assignments, selectedRegion]);

  const effectiveSelectedCat: CategoryId | null = useMemo(() => {
    if (!selectedAssign.category) return null;
    if (
      selectedAssign.compositeLocked &&
      selectedAssign.category !== "special" &&
      selectedAssign.category !== "bulky"
    ) {
      return "general";
    }
    if (selectedAssign.contaminated && RECYCLABLE_DIRTY.includes(selectedAssign.category)) {
      return "general";
    }
    return selectedAssign.category;
  }, [selectedAssign]);

  const partBreakdown = useMemo(
    () => (effectiveSelectedCat ? getPartBreakdown(selectedAssign.label, effectiveSelectedCat) : null),
    [selectedAssign.label, effectiveSelectedCat]
  );

  async function handleSaveAll() {
    const ready: BatchSaveItem[] = [];
    for (const r of session.regions) {
      const a = assignments[r.id] ?? defaultAssignmentFor(r);
      if (!a.category) continue;
      let eff = a.category;
      let contApplied = false;
      if (a.compositeLocked && eff !== "special" && eff !== "bulky") {
        eff = "general";
      } else if (a.contaminated && RECYCLABLE_DIRTY.includes(eff)) {
        eff = "general";
        contApplied = true;
      }
      ready.push({ region: r, assignment: a, effectiveCategory: eff, contaminationApplied: contApplied });
    }
    if (ready.length === 0) return;
    setSaving(true);
    try {
      await onSaveBatch(ready);
    } finally {
      setSaving(false);
    }
  }

  const clutterMeta = CLUTTER_BADGE[session.clutterLevel];
  const previewSrc = useEnhanced && session.enhancedPreviewUrl ? session.enhancedPreviewUrl : session.previewUrl;

  return (
    <TossCard style={{ borderLeft: "5px solid var(--accent)" }}>
      <div className="card-h">
        <span>
          묶음·혼합 사진 분석 ({session.regions.length}개 영역)
        </span>
        <div className="row" style={{ gap: 6 }}>
          <span className={`pill ${clutterMeta.cls}`}>{clutterMeta.text}</span>
          <button
            type="button"
            className="btn sm"
            style={{ minHeight: 34, padding: "4px 8px" }}
            onClick={onClose}
            aria-label="묶음 사진 분석 닫기"
          >
            닫기
          </button>
        </div>
      </div>

      {session.isDemoSample && (
        <p className="tiny" style={{ marginTop: 0, color: "var(--accent)", fontWeight: 700 }}>
          예시 묶음 사진(택배상자·송장·페트병·양념 묻은 배달용기·캔·비닐)에 실제 픽셀 분할을 적용한 결과예요.
        </p>
      )}

      {/* 화질·겹침·송장 진단 스트립 */}
      <div className="row" style={{ gap: 6, marginBottom: 8 }}>
        <span className={`pill ${session.quality.flags.length ? "warn" : "ok"}`}>
          {session.quality.summary}
        </span>
        {session.overlapPairCount > 0 && (
          <span className="pill warn">겹침 {session.overlapPairCount}곳 · 영역별 확인</span>
        )}
        {session.piiZones.length > 0 && (
          <span className="pill">송장 의심 {session.piiZones.length}곳</span>
        )}
        {session.barcodes.length > 0 && (
          <span className="pill ok">바코드 {session.barcodes.length}건</span>
        )}
      </div>

      {/* 인터랙티브 묶음 사진 + 가우스 공간 벡터 SVG + 바운딩 박스 오버레이 */}
      <div
        ref={stageRef}
        className={`pile-stage ${addMode ? "add-mode" : ""}`}
        onClick={handleStageClick}
      >
        <img src={previewSrc} alt="분류할 쓰레기 묶음 사진" className="pile-img" />
        {showGaussian && (
          <svg
            className="gaussian-svg-overlay"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-label="물체별 가우스 분포 타원 및 고유벡터 시각화"
          >
            <defs>
              <radialGradient id="gaussGlowSel" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#14b8a6" stopOpacity="0.34" />
                <stop offset="65%" stopColor="#0d7377" stopOpacity="0.12" />
                <stop offset="100%" stopColor="#0d7377" stopOpacity="0" />
              </radialGradient>
              <radialGradient id="gaussGlowDim" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#0d9488" stopOpacity="0.18" />
                <stop offset="100%" stopColor="#0d9488" stopOpacity="0" />
              </radialGradient>
            </defs>
            {session.regions.map((r) => {
              const g = r.cues.gaussian;
              if (!g) return null;
              const isSel = r.id === selectedRegion?.id;
              const cx = g.spatial.muX * 100;
              const cy = g.spatial.muY * 100;
              const rx1 = g.spatial.rx1 * 100;
              const ry1 = g.spatial.ry1 * 100;
              const rx2 = g.spatial.rx2 * 100;
              const ry2 = g.spatial.ry2 * 100;
              const v1x = cx + g.spatial.v1[0] * rx2;
              const v1y = cy + g.spatial.v1[1] * rx2;
              const v2x = cx + g.spatial.v2[0] * ry2;
              const v2y = cy + g.spatial.v2[1] * ry2;
              return (
                <g key={`gv-${r.id}`} opacity={isSel ? 1 : 0.45}>
                  <ellipse
                    cx={cx}
                    cy={cy}
                    rx={rx2}
                    ry={ry2}
                    transform={`rotate(${g.spatial.angleDeg} ${cx} ${cy})`}
                    fill={isSel ? "url(#gaussGlowSel)" : "url(#gaussGlowDim)"}
                    stroke={isSel ? "#14b8a6" : "#64748b"}
                    strokeWidth={isSel ? 0.55 : 0.3}
                    strokeDasharray="1.8 1.2"
                  />
                  <ellipse
                    cx={cx}
                    cy={cy}
                    rx={rx1}
                    ry={ry1}
                    transform={`rotate(${g.spatial.angleDeg} ${cx} ${cy})`}
                    fill="none"
                    stroke={isSel ? "#0f766e" : "#94a3b8"}
                    strokeWidth={isSel ? 0.65 : 0.32}
                  />
                  {/* Primary & Secondary Eigenvectors v1, v2 */}
                  <line
                    x1={cx}
                    y1={cy}
                    x2={v1x}
                    y2={v1y}
                    stroke={isSel ? "#0d9488" : "#64748b"}
                    strokeWidth={isSel ? 0.75 : 0.35}
                    strokeLinecap="round"
                  />
                  <line
                    x1={cx}
                    y1={cy}
                    x2={v2x}
                    y2={v2y}
                    stroke={isSel ? "#f59e0b" : "#94a3b8"}
                    strokeWidth={isSel ? 0.55 : 0.28}
                    strokeLinecap="round"
                  />
                  <circle cx={cx} cy={cy} r={isSel ? 1.15 : 0.7} fill="#0d7377" stroke="#ffffff" strokeWidth="0.38" />
                  {isSel &&
                    g.keypoints.map((kp, ki) => (
                      <circle
                        key={ki}
                        cx={kp.x * 100}
                        cy={kp.y * 100}
                        r={0.6 + kp.weight * 0.65}
                        fill="#14b8a6"
                        fillOpacity="0.88"
                        stroke="#ffffff"
                        strokeWidth="0.32"
                      />
                    ))}
                </g>
              );
            })}
          </svg>
        )}
        {session.regions.map((r) => {
          const a = assignments[r.id];
          const isSel = r.id === selectedRegion?.id;
          const catMeta = a?.category ? CATS[a.category] : null;
          const borderColor = catMeta ? catMeta.color : "#d97706";
          return (
            <button
              key={r.id}
              type="button"
              className={`pile-box ${isSel ? "active" : ""} ${catMeta ? "assigned" : ""} ${
                maskPiiOverlay && r.cues.piiSuspected ? "pii-mask" : ""
              }`}
              style={{
                left: `${r.box.x * 100}%`,
                top: `${r.box.y * 100}%`,
                width: `${r.box.w * 100}%`,
                height: `${r.box.h * 100}%`,
                borderColor,
              }}
              onClick={(ev) => {
                if (addMode) return;
                ev.stopPropagation();
                selectRegion(r);
              }}
              aria-label={`영역 ${r.index} ${a?.label || ""}`}
            >
              <span className="pile-box-tag" style={{ background: borderColor }}>
                #{r.index} {catMeta ? catMeta.icon : "?"}
              </span>
              {maskPiiOverlay && r.cues.piiSuspected && (
                <span className="pile-pii-badge">송장 가림</span>
              )}
            </button>
          );
        })}
      </div>

      {/* 사진 도구 모음 (빠진 물건 찍어 추가 / 대비 보정 / 송장 가림) */}
      <div className="row" style={{ gap: 6, margin: "8px 0 10px" }}>
        <button
          type="button"
          className={`btn sm ${addMode ? "pri" : ""}`}
          onClick={() => setAddMode((v) => !v)}
        >
          {addMode ? "사진 위 빠진 물건을 탭하세요" : "+ 빠진 물건 추가"}
        </button>
        {session.enhancedPreviewUrl && (
          <button
            type="button"
            className={`btn sm ${useEnhanced ? "dark" : ""}`}
            onClick={() => setUseEnhanced((v) => !v)}
          >
            대비 보정 {useEnhanced ? "ON" : "OFF"}
          </button>
        )}
        <button
          type="button"
          className={`btn sm ${showGaussian ? "pri" : ""}`}
          aria-pressed={showGaussian}
          onClick={() => setShowGaussian((v) => !v)}
        >
          가우스 벡터 {showGaussian ? "ON" : "OFF"}
        </button>
        <button
          type="button"
          className={`btn sm ${maskPiiOverlay ? "dark" : ""}`}
          onClick={() => setMaskPiiOverlay((v) => !v)}
        >
          송장 가림 {maskPiiOverlay ? "ON" : "OFF"}
        </button>
      </div>

      {/* 영역 썸네일 칩 바 */}
      <div className="pile-strip" role="tablist" aria-label="감지된 쓰레기 영역 목록">
        {session.regions.map((r) => {
          const a = assignments[r.id] ?? defaultAssignmentFor(r);
          const isSel = r.id === selectedRegion?.id;
          const effCat = a.category
            ? a.compositeLocked && a.category !== "special" && a.category !== "bulky"
              ? "general"
              : a.contaminated && RECYCLABLE_DIRTY.includes(a.category)
                ? "general"
                : a.category
            : null;
          return (
            <button
              key={r.id}
              type="button"
              role="tab"
              aria-selected={isSel}
              className={`pile-thumb-chip ${isSel ? "active" : ""} ${effCat ? "done" : ""}`}
              onClick={() => selectRegion(r)}
            >
              <img src={r.cropPreviewUrl} alt={`영역 ${r.index}`} />
              <span>
                #{r.index} {effCat ? CATS[effCat].short : "미분류"}
              </span>
            </button>
          );
        })}
      </div>

      {/* 선택된 영역 세부 분류 패널 */}
      {selectedRegion && (
        <div className="pile-inspector">
          <div className="row" style={{ alignItems: "flex-start", marginBottom: 8 }}>
            <img
              src={selectedRegion.cropPreviewUrl}
              alt={`선택 영역 ${selectedRegion.index}`}
              className="pile-crop-lg"
            />
            <div className="sp">
              <div className="row" style={{ justifyContent: "space-between", gap: 6 }}>
                <b style={{ fontSize: 14 }}>
                  #{selectedRegion.index} {selectedAssign.label}
                </b>
                {session.regions.length > 1 && (
                  <button
                    type="button"
                    className="quiet-link"
                    style={{ minHeight: 32, padding: "2px 4px", fontSize: 11.5 }}
                    onClick={() => removeRegion(selectedRegion.id)}
                  >
                    이 영역 빼기
                  </button>
                )}
              </div>
              <div className="tiny" style={{ marginTop: 2 }}>
                시각 단서(참고): {selectedRegion.cues.surfaceTags.join(" · ")}
              </div>
              {selectedRegion.overlapsWith.length > 0 && (
                <div className="tiny" style={{ color: "var(--amber)", fontWeight: 700 }}>
                  다른 물건과 맞닿아 있어요. 안에 겹친 품목이 더 있으면 위에서 "+ 빠진 물건 추가"를 눌러 주세요.
                </div>
              )}
              {selectedRegion.cues.stainSuspected && (
                <div className="tiny" style={{ color: "var(--red-d)", fontWeight: 700 }}>
                  양념·기름 얼룩 단서가 보여요. 헹궈도 안 지워지면 아래 오염 체크를 켜 주세요.
                </div>
              )}
            </div>
          </div>

          {/* 0) 3단계 가우스 벡터 인식 근거 및 정확도 보정 패널 */}
          {selectedRegion.cues.gaussian && (
            <div className="gaussian-card" aria-label="가우스 벡터 인식 분석">
              <div className="gaussian-head">
                <div>
                  <span className="eyebrow-tag">GAUSSIAN VECTOR RECOGNITION · 3-STAGE</span>
                  <div style={{ fontWeight: 700, fontSize: 13.5, marginTop: 2 }}>
                    가우스 벡터 추정: {CATS[selectedRegion.cues.gaussian.topCategory].icon}{" "}
                    {CATS[selectedRegion.cues.gaussian.topCategory].name}{" "}
                    <span className="pill ok" style={{ marginLeft: 4 }}>
                      {selectedRegion.cues.gaussian.topConfidence}%
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn sm pri"
                  onClick={() => {
                    const topCat = selectedRegion.cues.gaussian.topCategory;
                    updateAssignment(selectedRegion.id, {
                      category: topCat,
                      label: selectedAssign.label.startsWith("영역 #") ? CATS[topCat].name : selectedAssign.label,
                    });
                  }}
                >
                  이 추정 적용
                </button>
              </div>

              {/* 3-stage pipeline progress badges */}
              <div className="gaussian-stages">
                {selectedRegion.cues.gaussian.stages.map((st) => (
                  <div key={st.stage} className="gaussian-stage-pill">
                    <div className="gaussian-stage-top">
                      <b>S{st.stage} {st.name}</b>
                      <span>{st.metric}</span>
                    </div>
                    <div className="tiny" style={{ margin: 0 }}>{st.detail}</div>
                  </div>
                ))}
              </div>

              {/* Top 4 contributing Gaussian feature vector axes */}
              <div className="gaussian-dims">
                {selectedRegion.cues.gaussian.featureDims.slice(0, 4).map((dim) => (
                  <div key={dim.id} className="gaussian-dim-row">
                    <span className="gaussian-dim-lbl">{dim.label}</span>
                    <div className="gaussian-dim-bar">
                      <span style={{ width: `${dim.contribution}%` }} />
                    </div>
                    <span className="gaussian-dim-z">
                      {dim.zScore >= 0 ? `+${dim.zScore}` : dim.zScore}σ
                    </span>
                  </div>
                ))}
              </div>

              {/* Candidate posterior chips */}
              <div className="row" style={{ gap: 6, marginTop: 6 }}>
                {selectedRegion.cues.gaussian.candidates.map((cand) => (
                  <button
                    key={cand.category}
                    type="button"
                    className={`chip${selectedAssign.category === cand.category ? " on" : ""}`}
                    onClick={() =>
                      updateAssignment(selectedRegion.id, {
                        category: cand.category,
                        label: selectedAssign.label.startsWith("영역 #") ? CATS[cand.category].name : selectedAssign.label,
                      })
                    }
                  >
                    {CATS[cand.category].icon} {CATS[cand.category].short} {cand.probability}%
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 품목명 빠른 입력 */}
          <form
            className="row nowrap"
            style={{ marginBottom: 8 }}
            onSubmit={(e) => {
              e.preventDefault();
              applyQuickName(nameInput);
            }}
          >
            <input
              className="input-box sp"
              type="text"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="품목명 입력으로 자동 매칭 (예: 택배상자, 배달용기)"
              aria-label="선택 영역 품목명 입력"
            />
            <button type="submit" className="btn dark sm" style={{ flexShrink: 0 }}>
              적용
            </button>
          </form>

          {/* 1) 색·질감 참고 빠른 후보 + 분리배출 표시 마크 빠른 선택 (S2-5) */}
          <div style={{ marginBottom: 8 }}>
            <div className="tiny" style={{ fontWeight: 700, marginBottom: 4 }}>
              포장 분리배출 표시 마크 · 빠른 통 선택 (참고 후보 포함)
            </div>
            <div className="chips">
              {MARK_QUICK_CHIPS.map((mk) => {
                const active = selectedAssign.mark === mk.label || (selectedAssign.category === mk.category && !selectedAssign.mark && !mk.hardToRecycle);
                return (
                  <motion.button
                    key={mk.id}
                    type="button"
                    whileTap={{ scale: 0.95 }}
                    transition={TOSS_SPRING}
                    className={`chip ${active ? "on" : ""}`}
                    onClick={() =>
                      updateAssignment(selectedRegion.id, {
                        category: mk.category,
                        mark: mk.label,
                        label: selectedAssign.label.startsWith("영역 #") ? mk.label : selectedAssign.label,
                        compositeLocked: Boolean(mk.hardToRecycle),
                      })
                    }
                  >
                    {CATS[mk.category].icon} {mk.label}
                  </motion.button>
                );
              })}
            </div>
          </div>

          {/* 2) 전체 12개 수거함 중 직접 선택 */}
          <details style={{ marginBottom: 8 }}>
            <summary className="tiny" style={{ cursor: "pointer", fontWeight: 700, padding: "4px 0" }}>
              전체 12개 분류 통에서 고르기 (음식물·전용수거함·대형폐기물 포함)
            </summary>
            <div className="chips" style={{ marginTop: 6 }}>
              {CAT_LIST.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`chip ${selectedAssign.category === c.id ? "on" : ""}`}
                  onClick={() =>
                    updateAssignment(selectedRegion.id, {
                      category: c.id,
                      mark: null,
                      label: selectedAssign.label.startsWith("영역 #") ? c.name : selectedAssign.label,
                    })
                  }
                >
                  {c.icon} {c.short}
                </button>
              ))}
            </div>
          </details>

          {/* 3) 상태 분기 토글: 오염(S2-2/S5-2) & 복합재질 분리 불가 */}
          <div className="row" style={{ gap: 12, marginBottom: 6 }}>
            <label className="row" style={{ gap: 6, fontSize: 12.5, cursor: "pointer", minHeight: 38 }}>
              <input
                type="checkbox"
                checked={selectedAssign.contaminated}
                onChange={(e) =>
                  updateAssignment(selectedRegion.id, { contaminated: e.target.checked })
                }
                style={{ width: 18, height: 18 }}
              />
              <span>헹궈도 기름·양념이 안 지워져요</span>
            </label>
            <label className="row" style={{ gap: 6, fontSize: 12.5, cursor: "pointer", minHeight: 38 }}>
              <input
                type="checkbox"
                checked={selectedAssign.compositeLocked}
                onChange={(e) =>
                  updateAssignment(selectedRegion.id, { compositeLocked: e.target.checked })
                }
                style={{ width: 18, height: 18 }}
              />
              <span>여러 재질이 붙어 분리 불가</span>
            </label>
          </div>

          {/* 4) 부품별 재질 분해 안내 (S2-1) */}
          {partBreakdown && (
            <div className="parts-box">
              <div style={{ fontWeight: 700, fontSize: 12.5, marginBottom: 4 }}>
                {partBreakdown.title}
              </div>
              <div className="parts-list">
                {partBreakdown.parts.map((pt) => (
                  <div key={pt.part} className="part-row">
                    <span className="pill" style={{ borderColor: CATS[pt.category].color }}>
                      {CATS[pt.category].icon} {pt.part} → {CATS[pt.category].short}
                    </span>
                    <span className="tiny" style={{ margin: 0 }}>{pt.note}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {nextUnassigned && (
            <div style={{ marginTop: 8, textAlign: "right" }}>
              <button
                type="button"
                className="btn sm pri"
                onClick={() => selectRegion(nextUnassigned)}
              >
                다음 미분류 (#{nextUnassigned.index}) 보기 →
              </button>
            </div>
          )}
        </div>
      )}

      {/* 수거함별 묶음 정리 보드 */}
      <div className="bundle-board">
        <div className="row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
          <b style={{ fontSize: 14 }}>
            수거함별 정리 보드 ({plan.assignedCount}/{plan.totalCount} 분류됨)
          </b>
          {plan.groups.length > 0 && (
            <span className="pill ok">{plan.groups.length}개 통으로 분리</span>
          )}
        </div>

        {/* 예외·주의 항목만 눈에 띄게 강조 */}
        {plan.exceptions.length > 0 && (
          <div className="caution-box" style={{ marginBottom: 8 }}>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>주의·예외 확인 ({plan.exceptions.length}건)</div>
            {plan.exceptions.map((ex) => (
              <div key={ex.id} style={{ fontSize: 12.5, marginBottom: 2 }}>
                • <b>{ex.label}</b>: {ex.reason}
              </div>
            ))}
          </div>
        )}

        {/* 손질 우선순위 3단계 */}
        {plan.prepOrder.length > 0 && (
          <ol className="steps-list" style={{ marginBottom: 10 }}>
            {plan.prepOrder.map((p) => (
              <li key={p.step}>
                <b>{p.step}</b> — {p.detail}
              </li>
            ))}
          </ol>
        )}

        {/* 수거함별 묶음 카드 + 공식 확인 URL */}
        {plan.groups.length > 0 ? (
          <div className="bundle-groups">
            {plan.groups.map((g) => (
              <div
                key={g.category}
                className="bundle-group-card"
                style={{ borderLeft: `4px solid ${g.meta.color}` }}
              >
                <div className="row" style={{ justifyContent: "space-between", marginBottom: 3 }}>
                  <b style={{ fontSize: 13.5 }}>
                    {g.meta.icon} {g.meta.name} ({g.items.length})
                  </b>
                  <span className="tiny" style={{ margin: 0 }}>{g.meta.mark}</span>
                </div>
                <div style={{ fontSize: 12.5, marginBottom: 4 }}>
                  {g.items.map((it) => it.label).join(", ")}
                </div>
                <div className="tiny" style={{ margin: "0 0 4px" }}>{g.meta.checkTip}</div>
                {g.attentionNote && (
                  <div className="tiny" style={{ color: "var(--amber)", fontWeight: 700, margin: "0 0 4px" }}>
                    {g.attentionNote}
                  </div>
                )}
                <div className="ref-links" style={{ marginTop: 4 }}>
                  {g.meta.officialRefs.slice(0, 1).map((ref) => (
                    <a
                      key={ref.url}
                      className="ref-link"
                      href={ref.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {ref.label} ↗
                    </a>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="tiny">
            위 사진에서 각 영역(#1~#{session.regions.length})을 눌러 통을 고르면 수거함별 정리 순서가 바로 만들어져요.
          </p>
        )}

        <div className="row" style={{ marginTop: 10 }}>
          <motion.button
            type="button"
            whileTap={{ scale: 0.97 }}
            transition={TOSS_SPRING}
            className="btn pri sp"
            disabled={plan.assignedCount === 0 || saving}
            onClick={handleSaveAll}
          >
            {saving
              ? "묶음 기록 저장 중..."
              : `분류된 ${plan.assignedCount}개 한 번에 기록하기`}
          </motion.button>
        </div>
      </div>

      {/* S3-7 처리 과정 투명 공개 (접어 두기) */}
      <details style={{ marginTop: 10 }}>
        <summary className="tiny" style={{ cursor: "pointer", fontWeight: 700 }}>
          이미지 처리 세부 단계 보기 ({session.originalWidth}×{session.originalHeight}, {session.kb} KB)
        </summary>
        <div className="trace-box">
          {session.trace.map((t) => (
            <div key={t.step} className="trace-row">
              <b>{t.step}</b>
              <span>{t.detail}</span>
              <small>{t.ms}ms</small>
            </div>
          ))}
        </div>
      </details>
    </TossCard>
  );
};
