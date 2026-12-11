import React, { useMemo, useState } from "react";
import {
  buildEvalThresholdModel,
  buildLearnPeriodModel,
  buildNutriCompareModel,
  buildRegionalChartModel,
  formatManCount,
  type EvalThresholdKey,
  type LearnPeriodDays,
  type RegionalMetric,
  type RegionalRowLike,
} from "@/domain/chartCalc";
import type { CategoryMastery, LifecycleStage, MaterializedScan } from "@/domain/feedbackLoop";
import type { CategoryId } from "@/domain/schemas";
import type { CatalogProduct } from "@/domain/recommender";

const STAGE_LABEL: Record<LifecycleStage, string> = {
  active: "안내 단계",
  practicing: "연습 단계",
  mastered: "익숙함",
  graduated: "졸업",
};

/* ───────── 1. 동네 1인가구 TOP 10 비교 차트 (local 탭) ───────── */
export const RegionalInsightsChart: React.FC<{
  filtered: RegionalRowLike[];
  allRows: RegionalRowLike[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  refDateLabel?: string;
}> = ({ filtered, allRows, selectedId, onSelect }) => {
  const [metric, setMetric] = useState<RegionalMetric>("households");
  const model = useMemo(
    () => buildRegionalChartModel(filtered, allRows, selectedId, metric),
    [filtered, allRows, selectedId, metric]
  );

  const rowH = 26;
  const labelW = 94;
  const valW = 86;
  const plotW = 160;
  const svgW = labelW + plotW + valW;
  const svgH = Math.max(60, model.bars.length * rowH + 22);

  return (
    <div className="fc-wrap" aria-label="1인가구 상위 10개 시군구 비교 차트">
      <div className="fc-head">
        <div className="fc-seg" role="group" aria-label="비교 기준 선택">
          <button
            type="button"
            className={`btn sm${metric === "households" ? " pri" : ""}`}
            aria-pressed={metric === "households"}
            onClick={() => setMetric("households")}
          >
            가구 수
          </button>
          <button
            type="button"
            className={`btn sm${metric === "ratio" ? " pri" : ""}`}
            aria-pressed={metric === "ratio"}
            onClick={() => setMetric("ratio")}
          >
            비율(%)
          </button>
        </div>
      </div>

      <div className="fc-kpi-row">
        <div className="fc-kpi">
          <span>필터 지역</span>
          <b>{model.matchedCount}곳</b>
        </div>
        <div className="fc-kpi">
          <span>선택 동네</span>
          <b>{model.selectedLabel ? model.selectedLabel.split(" ").slice(-1)[0] : "미선택"}</b>
        </div>
        <div className="fc-kpi">
          <span>표시 범위</span>
          <b>상위 {model.bars.length}곳</b>
        </div>
      </div>

      {model.bars.length === 0 ? (
        <p className="sub-text" style={{ margin: "8px 0" }}>현재 필터에 해당하는 1인가구 통계가 없어요.</p>
      ) : (
        <svg
          className="fc-svg"
          viewBox={`0 0 ${svgW} ${svgH}`}
          role="img"
          aria-label={`상위 ${model.bars.length}개 시군구 ${metric === "households" ? "1인가구 수" : "1인가구 비율"} 가로 막대그래프 (0 기준축)`}
        >
          <line x1={labelW} y1={4} x2={labelW} y2={svgH - 18} stroke="var(--ol)" strokeWidth="1.5" />
          {[0, 0.5, 1].map((t) => {
            const x = labelW + plotW * t;
            const tickLabel =
              metric === "households"
                ? t === 0
                  ? "0"
                  : formatManCount(Math.round(model.axisMax * t))
                : `${Math.round(model.axisMax * t)}%`;
            return (
              <g key={t}>
                {t > 0 && (
                  <line x1={x} y1={4} x2={x} y2={svgH - 18} stroke="var(--ol)" strokeOpacity="0.16" strokeDasharray="3 3" />
                )}
                <text x={x} y={svgH - 4} textAnchor="middle" fontSize="10" fill="var(--sub)">
                  {tickLabel}
                </text>
              </g>
            );
          })}
          {model.bars.map((b, i) => {
            const y = 8 + i * rowH;
            const w = Math.max(2, (b.pctOfMax / 100) * plotW);
            const fill = b.selected ? "var(--accent)" : i === 0 ? "var(--green-d)" : "var(--green)";
            return (
              <g
                key={b.id}
                role="button"
                tabIndex={0}
                aria-label={`${b.label} 선택 (${formatManCount(b.households)}가구, ${b.ratio.toFixed(1)}%)`}
                className="fc-bar-hit"
                style={{ cursor: "pointer" }}
                onClick={() => onSelect(b.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelect(b.id);
                  }
                }}
              >
                <text x={labelW - 6} y={y + 13} textAnchor="end" fontSize="11" fontWeight={b.selected ? "800" : "600"} fill="var(--ink)">
                  {b.label}
                </text>
                <rect x={labelW} y={y + 2} width={w} height={15} rx={4} fill={fill} opacity={b.selected ? 1 : 0.88} />
                <text x={labelW + w + 5} y={y + 13} fontSize="10.5" fontWeight="700" fill="var(--ink)">
                  {metric === "households"
                    ? `${formatManCount(b.households)} (${b.ratio.toFixed(0)}%)`
                    : `${b.ratio.toFixed(1)}% (${formatManCount(b.households)})`}
                </text>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
};

/* ───────── 2. 학습 기간별 스캔·분류 도넛·숙련도 차트 (learn 탭) ───────── */
export const LearnAnalyticsCharts: React.FC<{
  scans: MaterializedScan[];
  mastery: Record<CategoryId, CategoryMastery>;
  um2Acc: number | null;
  weeklyActiveDays: number;
}> = ({ scans, mastery, um2Acc, weeklyActiveDays }) => {
  const [period, setPeriod] = useState<LearnPeriodDays>(14);
  const model = useMemo(() => buildLearnPeriodModel(scans, mastery, period), [scans, mastery, period]);

  const W = 340;
  const H = 122;
  const padL = 26;
  const plotW = W - padL - 6;
  const bw = plotW / Math.max(1, model.daily.length);
  const labelEvery = period === 30 ? 5 : period === 14 ? 2 : 1;

  // Donut geometry (radius 36, circumference ~ 226.2)
  const R = 36;
  const C = 2 * Math.PI * R;

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <section className="card">
        <div className="fc-head">
          <div>
            <h2 className="card-h" style={{ margin: 0 }}>
              최근 {period}일 총 {model.totalScans}건 확인
            </h2>
            <p className="tiny" style={{ margin: "2px 0 0" }}>
              {model.peakCount > 0 ? `가장 많이 확인한 날은 ${model.peakLabel} (${model.peakCount}건)이에요.` : "기간을 바꾸거나 물건을 찍으면 그래프가 그려져요."}
            </p>
          </div>
          <div className="fc-seg" role="group" aria-label="조회 기간 선택">
            {([7, 14, 30] as LearnPeriodDays[]).map((d) => (
              <button
                key={d}
                type="button"
                className={`btn sm${period === d ? " pri" : ""}`}
                aria-pressed={period === d}
                onClick={() => setPeriod(d)}
              >
                {d}일
              </button>
            ))}
          </div>
        </div>

        <div className="fc-kpi-row">
          <div className="fc-kpi">
            <span>{period}일 확인</span>
            <b>{model.totalScans}건</b>
          </div>
          <div className="fc-kpi">
            <span>스스로 맞힘</span>
            <b>{um2Acc == null ? "-" : `${Math.round(um2Acc * 100)}%`}</b>
          </div>
          <div className="fc-kpi">
            <span>이번 주 활동</span>
            <b>{weeklyActiveDays}일</b>
          </div>
        </div>

        <svg
          className="fc-svg"
          viewBox={`0 0 ${W} ${H + 22}`}
          role="img"
          aria-label={`최근 ${period}일 일별 확인 건수 막대그래프 (0 기준축, 단위 건)`}
        >
          {[0, 0.5, 1].map((t) => {
            const y = H - t * (H - 18);
            const v = Math.round(model.axisMax * t);
            return (
              <g key={t}>
                <line
                  x1={padL}
                  y1={y}
                  x2={W - 4}
                  y2={y}
                  stroke="var(--ol)"
                  strokeOpacity={t === 0 ? 0.85 : 0.16}
                  strokeDasharray={t === 0 ? undefined : "3 3"}
                />
                <text x={padL - 4} y={y + 3} textAnchor="end" fontSize="9.5" fill="var(--sub)">
                  {v}
                </text>
              </g>
            );
          })}
          <text x={4} y={10} fontSize="9.5" fontWeight="700" fill="var(--sub)">건</text>
          {model.daily.map((d, i) => {
            const h = (d.total / model.axisMax) * (H - 18);
            const x = padL + i * bw + Math.max(1, bw * 0.14);
            const w = Math.max(3, bw * 0.72);
            const isPeak = d.total > 0 && d.total === model.peakCount;
            return (
              <g key={d.key}>
                <rect x={x} y={H - h} width={w} height={Math.max(0, h)} rx={2} fill={isPeak ? "var(--green-d)" : "var(--green)"} />
                {d.total > 0 && period <= 14 && (
                  <text x={x + w / 2} y={H - h - 4} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--ink)">
                    {d.total}
                  </text>
                )}
                {(i === model.daily.length - 1 || (i % labelEvery === 0 && i < model.daily.length - 2)) && (
                  <text x={x + w / 2} y={H + 15} textAnchor="middle" fontSize="9.5" fill="var(--sub)">
                    {d.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        <p className="fc-src">출처: 내 기기 로컬 기록 · 단위: 건 · 0 기준축.</p>
      </section>

      <section className="card">
        <h2 className="card-h">
          <span>{period}일 분류 구성과 숙련도</span>
          <span className="pill ok">익숙·졸업 {model.graduatedOrMasteredCount}종</span>
        </h2>

        {model.shares.length === 0 ? (
          <p className="sub-text" style={{ marginBottom: 0 }}>기록이 쌓이면 분류별 비율과 숙련도가 여기에 나타나요.</p>
        ) : (
          <div className="fc-split">
            <svg
              className="fc-donut"
              viewBox="0 0 100 100"
              role="img"
              aria-label={`최근 ${period}일 총 ${model.totalScans}건의 분류 구성 도넛 차트`}
            >
              <circle cx="50" cy="50" r={R} fill="none" stroke="var(--cream-2)" strokeWidth="14" />
              {(() => {
                let offset = 0;
                return model.shares.map((s) => {
                  const len = s.share * C;
                  const el = (
                    <circle
                      key={s.cat}
                      cx="50"
                      cy="50"
                      r={R}
                      fill="none"
                      stroke={s.color}
                      strokeWidth="14"
                      strokeDasharray={`${len} ${C - len}`}
                      strokeDashoffset={-offset}
                      transform="rotate(-90 50 50)"
                    />
                  );
                  offset += len;
                  return el;
                });
              })()}
              <text x="50" y="47" textAnchor="middle" fontSize="14" fontWeight="800" fill="var(--ink)">
                {model.totalScans}건
              </text>
              <text x="50" y="60" textAnchor="middle" fontSize="9" fill="var(--sub)">
                전체 확인
              </text>
            </svg>

            <div className="fc-bars-col">
              {model.shares.slice(0, 6).map((s) => (
                <div key={s.cat} className="fc-bar-row">
                  <span className="fc-bar-lbl">{s.label}</span>
                  <div className="fc-bar-track" aria-hidden="true">
                    <i style={{ width: `${Math.round(s.share * 100)}%`, background: s.color }} />
                  </div>
                  <span className="fc-bar-val">
                    {s.count}건 ({Math.round(s.share * 100)}%)
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {model.masteryRows.length > 0 && (
          <div style={{ marginTop: 12 }}>
            <div className="tiny" style={{ fontWeight: 700, marginBottom: 6 }}>
              분류별 혼자 버리기 익숙함 (낮은 순 · 복습 우선)
            </div>
            <div style={{ display: "grid", gap: 6 }}>
              {model.masteryRows.slice(0, 6).map((m) => (
                <div key={m.cat} className="fc-bar-row">
                  <span className="fc-bar-lbl">{m.label}</span>
                  <div className="fc-bar-track" aria-hidden="true">
                    <i style={{ width: `${m.scorePct}%`, background: m.scorePct >= 80 ? "var(--green-d)" : "var(--green)" }} />
                  </div>
                  <span className="fc-bar-val">
                    {m.scorePct}% · {STAGE_LABEL[m.stage]}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
        <p className="fc-src">도넛 중앙은 절대 건수({model.totalScans}건)를 함께 표기해요 · 출처: 내 기기 로컬 기록.</p>
      </section>
    </div>
  );
};

/* ───────── 3. 추천 기준 정확도(eval.json) & 영양 비교 차트 (rec 탭) ───────── */
export const RecEvalChart: React.FC<{ evalData: Record<string, unknown> | null }> = ({ evalData }) => {
  const [thr, setThr] = useState<EvalThresholdKey>("0.8");
  const model = useMemo(() => buildEvalThresholdModel(evalData, thr), [evalData, thr]);
  if (!model) return null;

  return (
    <section className="card">
      <div className="fc-head">
        <div>
          <h2 className="card-h" style={{ margin: 0 }}>
            기준을 높이면 추천 정확도는 올라가고 알림은 줄어요
          </h2>
          <p className="tiny" style={{ margin: "2px 0 0" }}>
            기준 버튼을 누르면 정확도와 예상 알림 건수가 바로 바뀌어요.
          </p>
        </div>
      </div>

      <div className="fc-seg" role="group" aria-label="추천 기준 선택" style={{ marginTop: 6 }}>
        {model.rows.map((r) => (
          <button
            key={r.key}
            type="button"
            className={`btn sm${r.key === model.active.key ? " pri" : ""}`}
            aria-pressed={r.key === model.active.key}
            onClick={() => setThr(r.key)}
          >
            {r.label}
          </button>
        ))}
      </div>

      <div className="fc-kpi-row">
        <div className="fc-kpi">
          <span>선택 기준 정확도</span>
          <b>{model.active.precisionPct}%</b>
        </div>
        <div className="fc-kpi">
          <span>시험 알림 건수</span>
          <b>{model.active.alertCount.toLocaleString("ko-KR")}건</b>
        </div>
        <div className="fc-kpi">
          <span>가상 시험 인원</span>
          <b>{model.totalVirtualUsers}명</b>
        </div>
      </div>

      <svg
        className="fc-svg"
        viewBox="0 0 340 156"
        role="img"
        aria-label="추천 기준별 정확도 가로 막대그래프 (0~100% 기준축)"
      >
        <line x1={74} y1={6} x2={74} y2={136} stroke="var(--ol)" strokeWidth="1.5" />
        {[0, 50, 100].map((v) => {
          const x = 74 + (v / 100) * 172;
          return (
            <g key={v}>
              {v > 0 && <line x1={x} y1={6} x2={x} y2={136} stroke="var(--ol)" strokeOpacity="0.16" strokeDasharray="3 3" />}
              <text x={x} y={150} textAnchor="middle" fontSize="10" fill="var(--sub)">{v}%</text>
            </g>
          );
        })}
        {model.rows.map((r, i) => {
          const y = 12 + i * 25;
          const w = (r.precisionPct / 100) * 172;
          const active = r.key === model.active.key;
          return (
            <g
              key={r.key}
              role="button"
              tabIndex={0}
              aria-label={`${r.label} 선택 (정확도 ${r.precisionPct}%, 시험 알림 ${r.alertCount.toLocaleString("ko-KR")}건)`}
              className="fc-bar-hit"
              style={{ cursor: "pointer" }}
              onClick={() => setThr(r.key)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setThr(r.key);
                }
              }}
            >
              <text x={68} y={y + 12} textAnchor="end" fontSize="11" fontWeight={active ? "800" : "600"} fill="var(--ink)">
                {r.label}
              </text>
              <rect x={74} y={y + 1} width={w} height={15} rx={4} fill={active ? "var(--green-d)" : "var(--green)"} opacity={active ? 1 : 0.55} />
              <text x={74 + w + 5} y={y + 12} fontSize="10" fontWeight={active ? "800" : "600"} fill="var(--ink)">
                {r.precisionPct}% ({r.alertCount.toLocaleString("ko-KR")}건)
              </text>
            </g>
          );
        })}
      </svg>

      <p className="fc-src">
        출처: 식약처 식품영양성분 DB(5,572개) · 가상 사용자 {model.totalVirtualUsers}명 모의시험(실제 구매 데이터 아님). 0~100% 기준축.
      </p>
    </section>
  );
};

export const NutriCompareChart: React.FC<{
  selected: CatalogProduct;
  alternatives: CatalogProduct[];
}> = ({ selected, alternatives }) => {
  const [altIdx, setAltIdx] = useState(0);
  const alt = alternatives[altIdx] ?? alternatives[0];
  const model = useMemo(() => (alt ? buildNutriCompareModel(selected, alt) : null), [selected, alt]);
  if (!alt || !model || !model.rows.length) return null;

  const rowH = 34;
  const svgH = model.rows.length * rowH + 26;

  return (
    <div className="fc-wrap" style={{ marginTop: 12 }}>
      <div className="fc-head">
        <div>
          <b className="fc-title">{model.takeaway}</b>
          <div className="tiny" style={{ margin: "2px 0 0" }}>
            1일 영양성분 기준치(%) · 0 기준축 비교
          </div>
        </div>
      </div>

      {alternatives.length > 1 && (
        <div className="chips" style={{ margin: "6px 0" }}>
          {alternatives.map((p, idx) => (
            <button
              key={p.id}
              type="button"
              className={`chip${idx === altIdx ? " on" : ""}`}
              onClick={() => setAltIdx(idx)}
            >
              대체 {idx + 1}: {p.name.slice(0, 12)}
            </button>
          ))}
        </div>
      )}

      <div className="tiny" style={{ display: "flex", gap: 12, margin: "4px 0 6px" }}>
        <span>■ 선택: {selected.name.slice(0, 14)}</span>
        <span style={{ color: "var(--green-d)", fontWeight: 700 }}>■ 대체: {alt.name.slice(0, 14)}</span>
      </div>

      <svg
        className="fc-svg"
        viewBox={`0 0 340 ${svgH}`}
        role="img"
        aria-label="선택 제품과 대체품의 1일 영양성분 기준치 비교 가로 막대그래프"
      >
        <line x1={62} y1={4} x2={62} y2={svgH - 20} stroke="var(--ol)" strokeWidth="1.5" />
        {[0, 0.5, 1].map((t) => {
          const x = 62 + t * 185;
          return (
            <g key={t}>
              {t > 0 && <line x1={x} y1={4} x2={x} y2={svgH - 20} stroke="var(--ol)" strokeOpacity="0.16" strokeDasharray="3 3" />}
              <text x={x} y={svgH - 5} textAnchor="middle" fontSize="10" fill="var(--sub)">
                {Math.round(model.axisMaxDv * t)}%
              </text>
            </g>
          );
        })}
        {model.rows.map((r, i) => {
          const y = 8 + i * rowH;
          const bw = Math.max(2, (r.baseDvPct / model.axisMaxDv) * 185);
          const aw = Math.max(2, (r.altDvPct / model.axisMaxDv) * 185);
          return (
            <g key={r.key}>
              <text x={56} y={y + 16} textAnchor="end" fontSize="11" fontWeight="700" fill="var(--ink)">{r.label}</text>
              <rect x={62} y={y + 1} width={bw} height={10} rx={3} fill="var(--sub)" opacity="0.5" />
              <text x={62 + bw + 4} y={y + 9} fontSize="9.5" fill="var(--sub)">
                {r.baseVal}{r.unit}
              </text>
              <rect x={62} y={y + 14} width={aw} height={10} rx={3} fill="var(--green-d)" />
              <text x={62 + aw + 4} y={y + 22} fontSize="9.5" fontWeight="700" fill="var(--ink)">
                {r.altVal}{r.unit}
              </text>
            </g>
          );
        })}
      </svg>

      <p className="fc-src">출처: 식품의약품안전처 전국통합식품영양성분정보 표준데이터(15100064).</p>
    </div>
  );
};
