export type HouseholdPace = "light" | "average" | "frequent";

export interface StreamCycle {
  id: "pet_plastic" | "paper_box" | "can_glass" | "general_food";
  label: string;
  intervalDays: number;
  weight: number;
}

export interface CalendarDayCell {
  iso: string;
  dayOfMonth: number;
  weekdayIdx: number; // 0=Sun .. 6=Sat
  weekdayKo: string;
  inMonth: boolean;
  isAnchor: boolean;
  isCollectionDay: boolean;
  intensity: 0 | 1 | 2 | 3 | 4; // 0=여유, 4=가장 진한 최적 배출 추천일
  score: number;
  dueStreams: string[];
  reason: string;
}

export interface RecycleCalendarModel {
  year: number;
  monthIndex: number; // 0-11
  monthLabel: string;
  anchorIso: string;
  pace: HouseholdPace;
  collectionDays: string[];
  cycles: StreamCycle[];
  cells: CalendarDayCell[];
  topRecommendedDates: CalendarDayCell[];
  meta: {
    calc: "single_household_cycle_v1";
    source_note: string;
  };
}

const WEEKDAYS_KO = ["일", "월", "화", "수", "목", "금", "토"];

export const PACE_LABELS: Record<HouseholdPace, { label: string; desc: string }> = {
  light: { label: "집밥·미니멀", desc: "포장 쓰레기가 적은 편 (주 1회 중심)" },
  average: { label: "평균 1인가구", desc: "투명페트 4일 · 종이 7일 · 캔·유리 12일 주기" },
  frequent: { label: "배달·음료 잦음", desc: "음료·배달 용기가 빠르게 쌓이는 편 (주 2~3회)" },
};

export function getSingleHouseholdCycles(pace: HouseholdPace): StreamCycle[] {
  if (pace === "frequent") {
    return [
      { id: "pet_plastic", label: "투명페트·플라스틱", intervalDays: 3, weight: 1.4 },
      { id: "paper_box", label: "종이·택배상자", intervalDays: 5, weight: 1.2 },
      { id: "can_glass", label: "캔·유리병", intervalDays: 9, weight: 1.0 },
      { id: "general_food", label: "일반·음식물(참고)", intervalDays: 2, weight: 0.7 },
    ];
  }
  if (pace === "light") {
    return [
      { id: "pet_plastic", label: "투명페트·플라스틱", intervalDays: 6, weight: 1.4 },
      { id: "paper_box", label: "종이·택배상자", intervalDays: 10, weight: 1.2 },
      { id: "can_glass", label: "캔·유리병", intervalDays: 16, weight: 1.0 },
      { id: "general_food", label: "일반·음식물(참고)", intervalDays: 4, weight: 0.7 },
    ];
  }
  return [
    { id: "pet_plastic", label: "투명페트·플라스틱", intervalDays: 4, weight: 1.4 },
    { id: "paper_box", label: "종이·택배상자", intervalDays: 7, weight: 1.2 },
    { id: "can_glass", label: "캔·유리병", intervalDays: 12, weight: 1.0 },
    { id: "general_food", label: "일반·음식물(참고)", intervalDays: 3, weight: 0.7 },
  ];
}

export function formatIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function parseIsoLocal(iso: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function extractCollectionWeekdays(rawDays: string[] | string | null | undefined): string[] {
  const joined = Array.isArray(rawDays) ? rawDays.join(",") : String(rawDays ?? "");
  if (/매일/.test(joined)) return ["월", "화", "수", "목", "금", "토", "일"];
  const found = WEEKDAYS_KO.filter((w) => joined.includes(w));
  return found.length > 0 ? found : ["화", "목", "토"];
}

/**
 * Deterministic 1-person household disposal cycle heatmap calendar.
 * Encodes recommended disposal intensity (0..4) using accumulation cycle alignment + local collection days.
 */
export function buildRecycleCalendar(params: {
  year: number;
  monthIndex: number;
  anchorIso: string;
  pace: HouseholdPace;
  collectionDays: string[];
}): RecycleCalendarModel {
  const { year, monthIndex, anchorIso, pace } = params;
  const collectionDays = extractCollectionWeekdays(params.collectionDays);
  const cycles = getSingleHouseholdCycles(pace);
  const anchorDate = parseIsoLocal(anchorIso);
  const anchorMs = anchorDate.getTime();
  const DAY_MS = 86_400_000;

  const firstOfMonth = new Date(year, monthIndex, 1);
  const startOffset = firstOfMonth.getDay(); // 0=Sun
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const totalSlots = Math.ceil((startOffset + daysInMonth) / 7) * 7;

  const cells: CalendarDayCell[] = [];
  for (let slot = 0; slot < totalSlots; slot++) {
    const d = new Date(year, monthIndex, 1 - startOffset + slot);
    const iso = formatIsoDate(d);
    const inMonth = d.getMonth() === monthIndex;
    const weekdayIdx = d.getDay();
    const weekdayKo = WEEKDAYS_KO[weekdayIdx];
    const isAnchor = iso === formatIsoDate(anchorDate);
    const isCollectionDay = collectionDays.includes(weekdayKo);
    const diffDays = Math.round((d.getTime() - anchorMs) / DAY_MS);

    let score = 0;
    const dueStreams: string[] = [];

    if (diffDays > 0) {
      for (const cy of cycles) {
        if (diffDays < cy.intervalDays - 1) {
          // Still early in the first accumulation cycle right after anchor disposal
          const ratio = diffDays / cy.intervalDays;
          if (ratio >= 0.65) score += cy.weight * 0.22;
          continue;
        }
        const mod = diffDays % cy.intervalDays;
        const distToPeak = Math.min(mod, cy.intervalDays - mod);
        if (mod === 0) {
          score += cy.weight * 1.45;
          dueStreams.push(cy.label);
        } else if (distToPeak === 1 && cy.intervalDays >= 4) {
          score += cy.weight * 0.68;
          if (isCollectionDay) dueStreams.push(`${cy.label}(권장)`);
        } else if (mod / cy.intervalDays >= 0.72) {
          score += cy.weight * 0.25;
        }
      }
      if (isCollectionDay && score > 0) {
        score *= 1.38;
      } else if (!isCollectionDay) {
        score *= 0.45;
      }
    }

    let intensity: 0 | 1 | 2 | 3 | 4 = 0;
    if (diffDays > 0) {
      if (score >= 3.0) intensity = 4;
      else if (score >= 1.9) intensity = 3;
      else if (score >= 1.0) intensity = 2;
      else if (score >= 0.38) intensity = 1;
    }

    let reason = "아직 여유 있어요.";
    if (isAnchor) {
      reason = "지정한 분리수거 기준일이에요. 이 날짜를 기준으로 1인가구 배출 주기를 계산해요.";
    } else if (diffDays < 0) {
      reason = "기준일 이전 날짜예요. 기준일을 바꾸면 이전 기간도 추천해 드려요.";
    } else if (intensity >= 4) {
      reason = `최적 배출 추천일 · ${dueStreams.slice(0, 3).join(", ")} 주기가 겹치고 ${weekdayKo}요일 수거일과 맞아요.`;
    } else if (intensity === 3) {
      reason = `배출 추천일 · ${dueStreams.length ? dueStreams.slice(0, 2).join(", ") : "재활용 품목"} 배출하기 좋은 날이에요.`;
    } else if (intensity === 2) {
      reason = isCollectionDay
        ? `${weekdayKo}요일 수거일이에요. 페트·플라스틱 위주로 가볍게 내놓기 좋아요.`
        : "품목이 차오르는 중이에요. 다음 수거일에 묶어 버리면 편해요.";
    } else if (intensity === 1) {
      reason = "소량만 쌓이는 구간이에요. 며칠 모아 한 번에 배출해도 충분해요.";
    }

    cells.push({
      iso,
      dayOfMonth: d.getDate(),
      weekdayIdx,
      weekdayKo,
      inMonth,
      isAnchor,
      isCollectionDay,
      intensity,
      score: Math.round(score * 100) / 100,
      dueStreams,
      reason,
    });
  }

  const topRecommendedDates = cells
    .filter((c) => c.inMonth && c.intensity >= 3)
    .sort((a, b) => b.score - a.score || a.iso.localeCompare(b.iso))
    .slice(0, 5);

  return {
    year,
    monthIndex,
    monthLabel: `${year}년 ${monthIndex + 1}월`,
    anchorIso: formatIsoDate(anchorDate),
    pace,
    collectionDays,
    cycles,
    cells,
    topRecommendedDates,
    meta: {
      calc: "single_household_cycle_v1",
      source_note: "1인가구 평균 배출 주기 추정(투명페트 4일·종이 7일·캔/유리 12일 기준) + 선택 동네 재활용 수거 요일 결합",
    },
  };
}
