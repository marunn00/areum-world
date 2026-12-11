import React, { useMemo, useState } from "react";
import {
  buildRecycleCalendar,
  extractCollectionWeekdays,
  formatIsoDate,
  PACE_LABELS,
  type CalendarDayCell,
  type HouseholdPace,
} from "@/domain/recycleCalendar";

const WEEKDAY_HEADER = ["일", "월", "화", "수", "목", "금", "토"];

export const RecycleCalendarCard: React.FC<{
  regionLabel: string | null;
  homeRecycleDays?: string[];
  publicRecycleDay?: string | null;
}> = ({ regionLabel, homeRecycleDays, publicRecycleDay }) => {
  const today = useMemo(() => new Date(), []);
  const [anchorIso, setAnchorIso] = useState<string>(() => formatIsoDate(today));
  const [viewYear, setViewYear] = useState<number>(() => today.getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(() => today.getMonth());
  const [pace, setPace] = useState<HouseholdPace>("average");
  const [pickedIso, setPickedIso] = useState<string | null>(null);

  const collectionDays = useMemo(() => {
    if (homeRecycleDays && homeRecycleDays.length > 0) return extractCollectionWeekdays(homeRecycleDays);
    if (publicRecycleDay) return extractCollectionWeekdays(publicRecycleDay);
    return ["화", "목", "토"];
  }, [homeRecycleDays, publicRecycleDay]);

  const model = useMemo(
    () =>
      buildRecycleCalendar({
        year: viewYear,
        monthIndex: viewMonth,
        anchorIso,
        pace,
        collectionDays,
      }),
    [viewYear, viewMonth, anchorIso, pace, collectionDays]
  );

  const selectedCell: CalendarDayCell | null = useMemo(() => {
    if (pickedIso) {
      const hit = model.cells.find((c) => c.iso === pickedIso);
      if (hit) return hit;
    }
    return model.topRecommendedDates[0] ?? model.cells.find((c) => c.isAnchor) ?? null;
  }, [pickedIso, model]);

  const shiftMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const handleAnchorChange = (iso: string) => {
    if (!iso) return;
    setAnchorIso(iso);
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    if (m) {
      setViewYear(Number(m[1]));
      setViewMonth(Number(m[2]) - 1);
    }
    setPickedIso(null);
  };

  return (
    <section className="card cal-card" aria-label="1인가구 분리수거 추천 달력">
      <div className="card-h">
        <div>
          <span className="eyebrow-tag">1-PERSON CYCLE HEATMAP</span>
          <div style={{ marginTop: 2 }}>1인가구 분리수거 추천 달력</div>
        </div>
        <span className="pill ok">{collectionDays.join("·")} 수거</span>
      </div>
      <p className="sub-text" style={{ marginBottom: 10 }}>
        마지막으로 버렸거나 시작할 날짜를 고르면 1인가구 평균 배출 주기에 맞춰 추천 날짜를 <b>색의 진하기</b>로 표시해요.
      </p>

      <div className="cal-controls">
        <label className="cal-date-field">
          <span className="tiny" style={{ margin: 0, fontWeight: 700 }}>분리수거 기준 시기 선택</span>
          <input
            type="date"
            className="input-box"
            aria-label="분리수거 기준 날짜"
            value={anchorIso}
            onChange={(e) => handleAnchorChange(e.target.value)}
          />
        </label>
        <div className="cal-pace-group" role="group" aria-label="1인가구 배출 패턴">
          {(["light", "average", "frequent"] as HouseholdPace[]).map((p) => (
            <button
              key={p}
              type="button"
              className={`chip${pace === p ? " on" : ""}`}
              aria-pressed={pace === p}
              onClick={() => setPace(p)}
            >
              {PACE_LABELS[p].label}
            </button>
          ))}
        </div>
      </div>

      <div className="cal-nav-row">
        <button type="button" className="btn sm" aria-label="이전 달" onClick={() => shiftMonth(-1)}>
          ◀
        </button>
        <div style={{ textAlign: "center" }}>
          <b style={{ fontSize: 15 }}>{model.monthLabel}</b>
          <div className="tiny" style={{ margin: 0 }}>
            {regionLabel ? `${regionLabel} 수거 요일 반영` : "기본 화·목·토 수거 기준"}
          </div>
        </div>
        <button type="button" className="btn sm" aria-label="다음 달" onClick={() => shiftMonth(1)}>
          ▶
        </button>
      </div>

      {/* London Squared inspired monochrome teal intensity tile grid */}
      <div className="cal-weekdays" aria-hidden="true">
        {WEEKDAY_HEADER.map((w) => (
          <span key={w} className={collectionDays.includes(w) ? "is-col" : ""}>{w}</span>
        ))}
      </div>
      <div className="cal-grid" role="grid" aria-label={`${model.monthLabel} 분리수거 추천 강도 달력`}>
        {model.cells.map((cell) => {
          const isPicked = selectedCell?.iso === cell.iso;
          return (
            <button
              key={cell.iso}
              type="button"
              role="gridcell"
              className={`cal-tile lv-${cell.intensity}${cell.inMonth ? "" : " out"}${cell.isAnchor ? " anchor" : ""}${isPicked ? " picked" : ""}`}
              aria-label={`${cell.iso} (${cell.weekdayKo}요일), 추천 강도 ${cell.intensity}/4${cell.isAnchor ? ", 기준일" : ""}`}
              aria-pressed={isPicked}
              onClick={() => setPickedIso(cell.iso)}
            >
              <span className="cal-day-num">{cell.dayOfMonth}</span>
              {cell.isAnchor && <span className="cal-tag">기준</span>}
              {!cell.isAnchor && cell.intensity >= 4 && <span className="cal-tag">최적</span>}
              {!cell.isAnchor && cell.intensity === 3 && <span className="cal-tag">추천</span>}
            </button>
          );
        })}
      </div>

      <div className="cal-legend" aria-label="추천 강도 범례">
        <span className="tiny" style={{ margin: 0 }}>여유</span>
        {[0, 1, 2, 3, 4].map((lv) => (
          <span key={lv} className={`cal-swatch lv-${lv}`} title={`추천 강도 ${lv}`} />
        ))}
        <span className="tiny" style={{ margin: 0, fontWeight: 700, color: "var(--accent)" }}>최적 배출일</span>
      </div>

      {selectedCell && (
        <div className="cal-detail-box" role="status" aria-live="polite">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 6 }}>
            <b style={{ fontSize: 13.5 }}>
              {selectedCell.iso} ({selectedCell.weekdayKo}) · 강도 {selectedCell.intensity}/4
            </b>
            {!selectedCell.isAnchor && (
              <button
                type="button"
                className="quiet-link"
                style={{ minHeight: 30, fontSize: 12 }}
                onClick={() => handleAnchorChange(selectedCell.iso)}
              >
                이 날을 기준일로 설정
              </button>
            )}
          </div>
          <p className="tiny" style={{ margin: "4px 0 0", color: "var(--ink)" }}>{selectedCell.reason}</p>
        </div>
      )}

      <div className="cal-cycle-chips">
        {model.cycles.map((c) => (
          <span key={c.id} className="cal-cycle-pill">
            {c.label} <b>약 {c.intervalDays}일</b>
          </span>
        ))}
      </div>
    </section>
  );
};
