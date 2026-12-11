import React, { useMemo, useState } from "react";
import {
  DROPOFF_KIND_META,
  estimateMonthlyEcoReward,
  fetchLiveOsmDropoffs,
  type DropoffKind,
  type DropoffPoint,
  type RegionSpatialData,
} from "@/domain/localDropoff";

export const LocalDropoffRadarCard: React.FC<{
  spatial: RegionSpatialData;
  selectedDropoffId: string | null;
  onSelectDropoff: (id: string) => void;
  onMergeOsmDropoffs: (osmPoints: DropoffPoint[]) => void;
}> = ({ spatial, selectedDropoffId, onSelectDropoff, onMergeOsmDropoffs }) => {
  const [filterKind, setFilterKind] = useState<DropoffKind | "all">("all");
  const [loadingOsm, setLoadingOsm] = useState(false);
  const [osmStatus, setOsmStatus] = useState<string | null>(null);
  const [weeklyPet, setWeeklyPet] = useState(8);
  const [monthlyCarton, setMonthlyCarton] = useState(14);

  const visible = useMemo(() => {
    if (filterKind === "all") return spatial.dropoffs;
    return spatial.dropoffs.filter((d) => d.kind === filterKind);
  }, [spatial.dropoffs, filterKind]);

  const reward = useMemo(
    () => estimateMonthlyEcoReward(weeklyPet, monthlyCarton),
    [weeklyPet, monthlyCarton]
  );

  const pullLiveOsm = async () => {
    setLoadingOsm(true);
    setOsmStatus(null);
    try {
      const found = await fetchLiveOsmDropoffs(spatial.lat, spatial.lon, 1500);
      if (found.length > 0) {
        onMergeOsmDropoffs(found);
        setOsmStatus(`OpenStreetMap 실시간 수거함 ${found.length}곳을 3D 지도에 추가했어요.`);
      } else {
        setOsmStatus("반경 1.5km 내 등록된 OSM 수거함이 없어 로컬 큐레이션 거점을 유지해요.");
      }
    } catch {
      setOsmStatus("오프라인 상태이거나 OSM 응답이 지연돼 로컬 자원순환 데이터로 동작해요.");
    } finally {
      setLoadingOsm(false);
    }
  };

  return (
    <section className="card" aria-label="주변 분리수거·보상 거점 레이더">
      <div className="card-h">
        <div>
          <span className="eyebrow-tag">LOCAL DROPOFF & ECO-REWARD RADAR</span>
          <div style={{ marginTop: 2 }}>우리 동네 분리수거·보상 거점</div>
        </div>
        <button
          type="button"
          className="btn sm"
          disabled={loadingOsm}
          onClick={() => void pullLiveOsm()}
        >
          {loadingOsm ? "OSM 조회 중…" : "실시간 OSM 조회"}
        </button>
      </div>
      <p className="sub-text" style={{ marginBottom: 10 }}>
        로컬 데이터로 오프라인에서도 투명페트 무인회수기(네프론)·주민센터 교환소·폐건전지함을 바로 확인해요. 카드를 누르면 위 <b>3층 지적도 3D 지도</b>에 보행 동선이 연결돼요.
      </p>

      {osmStatus && (
        <div className="tiny" style={{ marginBottom: 8, color: "var(--accent)", fontWeight: 600 }}>
          {osmStatus}
        </div>
      )}

      <div className="chips" role="tablist" aria-label="수거 거점 종류 필터" style={{ marginBottom: 10 }}>
        <button
          type="button"
          role="tab"
          aria-selected={filterKind === "all"}
          className={`chip${filterKind === "all" ? " on" : ""}`}
          onClick={() => setFilterKind("all")}
        >
          전체 ({spatial.dropoffs.length})
        </button>
        {(Object.keys(DROPOFF_KIND_META) as DropoffKind[]).map((k) => {
          const cnt = spatial.dropoffs.filter((d) => d.kind === k).length;
          if (cnt === 0) return null;
          return (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={filterKind === k}
              className={`chip${filterKind === k ? " on" : ""}`}
              onClick={() => setFilterKind(k)}
            >
              {DROPOFF_KIND_META[k].short} ({cnt})
            </button>
          );
        })}
      </div>

      <div className="dropoff-list">
        {visible.map((d) => {
          const meta = DROPOFF_KIND_META[d.kind];
          const picked = selectedDropoffId === d.id;
          return (
            <button
              key={d.id}
              type="button"
              className={`dropoff-row${picked ? " on" : ""}`}
              aria-pressed={picked}
              onClick={() => onSelectDropoff(d.id)}
            >
              <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                <span className="row nowrap" style={{ gap: 6, minWidth: 0 }}>
                  <span className="dropoff-dot" style={{ background: meta.color }} />
                  <b style={{ fontSize: 13.5, textAlign: "left" }}>{d.name}</b>
                </span>
                <span className="pill ok" style={{ fontSize: 11, flexShrink: 0 }}>도보 {d.walkMin}분</span>
              </div>
              <div className="tiny" style={{ margin: "4px 0 2px", textAlign: "left" }}>
                {d.address} · {d.hours} {d.source === "osm" ? "· OSM 실시간" : "· 로컬"}
              </div>
              <div className="dropoff-reward-line">{d.rewardText}</div>
            </button>
          );
        })}
      </div>

      {/* Autonomous Local Insight: 1-Person Monthly Eco-Reward Simulator */}
      <div className="reward-sim-box">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
          <b style={{ fontSize: 13 }}>1인가구 월간 자원순환 보상 예측</b>
          <span className="pill info">탄소 {reward.co2SavedKg}kg 절감</span>
        </div>
        <div className="reward-sliders">
          <label className="tiny" style={{ margin: 0 }}>
            주간 투명페트·캔: <b>{weeklyPet}개</b>
            <input
              type="range"
              min={0}
              max={25}
              value={weeklyPet}
              onChange={(e) => setWeeklyPet(Number(e.target.value))}
              style={{ width: "100%" }}
            />
          </label>
          <label className="tiny" style={{ margin: 0 }}>
            월간 우유·멸균팩: <b>{monthlyCarton}개</b>
            <input
              type="range"
              min={0}
              max={60}
              value={monthlyCarton}
              onChange={(e) => setMonthlyCarton(Number(e.target.value))}
              style={{ width: "100%" }}
            />
          </label>
        </div>
        <div className="reward-kpi-strip">
          <div>
            <span>네프론 월 적립</span>
            <b>{reward.monthlyPointsWon.toLocaleString("ko-KR")}원</b>
          </div>
          <div>
            <span>종이팩 교환</span>
            <b>휴지 {reward.toiletPaperRolls}롤</b>
          </div>
          <div>
            <span>탄소 절감</span>
            <b>{reward.co2SavedKg} kg</b>
          </div>
        </div>
      </div>
    </section>
  );
};
