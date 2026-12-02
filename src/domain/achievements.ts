import type { FeedbackDerivedState } from "./feedbackLoop";
import type { CategoryId, UserPrefs } from "./schemas";
import { CATS, KB } from "./kb";

export interface AchievementDef {
  id: string;
  no: string;
  name: string;
  condition: string;
  category: "학습" | "정확도" | "다양성" | "탐험" | "숨김";
  rarityEst: string;
  rarityTier: "common" | "uncommon" | "rare" | "epic";
  reward: string;
  hidden: boolean;
  check: (state: FeedbackDerivedState, prefs: UserPrefs) => boolean;
}

/**
 * 스팀식 도전과제 16개 (05_피드백루프_설계.json 그대로 반영 · XP 항상 0 · 외형/칭호만 보상)
 */
export const ACHIEVEMENTS: AchievementDef[] = [
  {
    id: "a01",
    no: "01",
    name: "첫 라벨 확인",
    condition: "판정 결과를 확인해 라벨 1개 확정",
    category: "학습",
    rarityEst: "80%+ (추정)",
    rarityTier: "common",
    reward: "이름표 팻말",
    hidden: false,
    check: (s) => s.scans.some((r) => r.status !== "unconfirmed"),
  },
  {
    id: "a02",
    no: "02",
    name: "정정의 달인",
    condition: "서로 다른 5품목에서 후보를 바로잡아 정답",
    category: "정확도",
    rarityEst: "40% (추정)",
    rarityTier: "uncommon",
    reward: "칭호 '꼼꼼한 눈'",
    hidden: false,
    check: (s) => s.mistakeExhibition.length >= 5,
  },
  {
    id: "a04",
    no: "04",
    name: "열 가지 맛",
    condition: "서로 다른 10품목 확인·정답",
    category: "다양성",
    rarityEst: "50% (추정)",
    rarityTier: "common",
    reward: "화분 장식",
    hidden: false,
    check: (s) => new Set(s.scans.filter((r) => r.finalCategory).map((r) => r.item)).size >= 10,
  },
  {
    id: "a05",
    no: "05",
    name: "서른 가지 맛",
    condition: "서로 다른 30품목 확인·정답",
    category: "다양성",
    rarityEst: "15% (추정)",
    rarityTier: "rare",
    reward: "칭호 '분리배출 미식가'",
    hidden: false,
    check: (s) => new Set(s.scans.filter((r) => r.finalCategory).map((r) => r.item)).size >= 30,
  },
  {
    id: "a06",
    no: "06",
    name: "도감 한 장",
    condition: "서로 다른 5개 이상 분류를 모두 확인",
    category: "다양성",
    rarityEst: "10% (추정)",
    rarityTier: "rare",
    reward: "분류 캐릭터 장식",
    hidden: false,
    check: (s) => new Set(s.scans.map((r) => r.finalCategory).filter(Boolean)).size >= 5,
  },
  {
    id: "a09",
    no: "09",
    name: "세 번의 다른 날",
    condition: "같은 품목을 서로 다른 3일 정답 → 동 등급 카드",
    category: "학습",
    rarityEst: "30% (추정)",
    rarityTier: "uncommon",
    reward: "카드 테두리(동)",
    hidden: false,
    check: (s) => Object.values(s.cardTiers).some((c) => c.days >= 3),
  },
  {
    id: "a11",
    no: "11",
    name: "금빛 지식",
    condition: "서로 다른 7일 정답 카드 3장 달성",
    category: "학습",
    rarityEst: "4% (추정)",
    rarityTier: "epic",
    reward: "카드 테두리(금)",
    hidden: false,
    check: (s) => Object.values(s.cardTiers).filter((c) => c.tier === "gold").length >= 3,
  },
  {
    id: "a12",
    no: "12",
    name: "졸업식",
    condition: "통 친구 1명 졸업 확정",
    category: "학습",
    rarityEst: "20% (추정)",
    rarityTier: "rare",
    reward: "졸업모 장식",
    hidden: false,
    check: (_s, p) => Object.keys(p.graduatedConfirmed).length >= 1,
  },
  {
    id: "a14",
    no: "14",
    name: "이사 상자 포장",
    condition: "지역 변경 후 이사 상자 1회 보관",
    category: "탐험",
    rarityEst: "10% (추정)",
    rarityTier: "rare",
    reward: "이사 상자 장식",
    hidden: false,
    check: (_s, p) => p.movingBoxes.length >= 1,
  },
  {
    id: "a15",
    no: "15",
    name: "오답이 전시되다",
    condition: "틀렸다 고친 품목 3개 전시관 등록",
    category: "정확도",
    rarityEst: "45% (추정)",
    rarityTier: "common",
    reward: "전시관 액자",
    hidden: false,
    check: (s) => s.mistakeExhibition.length >= 3,
  },
  {
    id: "a18",
    no: "18",
    name: "헷갈리는 것 정복",
    condition: "뼈·영수증·보냉상자 등 경계 품목 3종 이상 정답",
    category: "정확도",
    rarityEst: "12% (추정)",
    rarityTier: "rare",
    reward: "칭호 '경계 해결사'",
    hidden: false,
    check: (s) => {
      const trickyNames = new Set(KB.filter((k) => k.tricky).map((k) => k.item));
      const hit = new Set(s.scans.filter((r) => r.status !== "unconfirmed" && trickyNames.has(r.item)).map((r) => r.item));
      return hit.size >= 3;
    },
  },
  {
    id: "a21",
    no: "21",
    name: "기억 속 규칙",
    condition: "도움 없이 독립 정답률 80% 이상 (5회 이상 시도)",
    category: "정확도",
    rarityEst: "10% (추정)",
    rarityTier: "rare",
    reward: "칭호 '스스로 할 줄 아는 사람'",
    hidden: false,
    check: (s) => {
      const tot = (Object.keys(CATS) as CategoryId[]).reduce((sum, c) => sum + s.mastery[c].independentTotal, 0);
      return tot >= 5 && (s.um2IndependentAcc ?? 0) >= 0.8;
    },
  },
  {
    id: "a22",
    no: "22",
    name: "우리 집 회고",
    condition: "주간 회고 카드를 열어 확인",
    category: "탐험",
    rarityEst: "30% (추정)",
    rarityTier: "uncommon",
    reward: "회고 표지 스킨",
    hidden: false,
    check: (_s, p) => p.weeklyReviewSeenAt != null,
  },
  {
    id: "a23",
    no: "23",
    name: "이름 없는 쓰레기",
    condition: "AI가 보류한 물건에 직접 분류를 알려 줌",
    category: "숨김",
    rarityEst: "2% (추정)",
    rarityTier: "epic",
    reward: "칭호 '처음 발견한 사람'",
    hidden: true,
    check: (s) => s.scans.some((r) => r.hold && r.status === "corrected"),
  },
  {
    id: "a25",
    no: "25",
    name: "이른 아침",
    condition: "우리 집 배출 일정을 직접 확인해 저장",
    category: "숨김",
    rarityEst: "7% (추정)",
    rarityTier: "rare",
    reward: "칭호 '일찍 일어난 새'",
    hidden: true,
    check: (_s, p) => p.homeSchedule != null,
  },
  {
    id: "a26",
    no: "26",
    name: "쓰레기 없는 날",
    condition: "오늘 스캔 없이 퀴즈나 미니게임만으로 학습 완료",
    category: "숨김",
    rarityEst: "25% (추정)",
    rarityTier: "uncommon",
    reward: "마당 꽃 1송이",
    hidden: true,
    check: (s) => s.todayScans === 0 && (s.gameLastDay === s.todayKey || s.todayIndependentAttempts > 0),
  },
];

export interface DecorItem {
  id: string;
  type: "skin" | "hat" | "room" | "theme";
  name: string;
  color?: string;
  reqAchievement?: string;
  reqDesc: string;
}

export const DECOR: DecorItem[] = [
  { id: "green", type: "skin", name: "새싹 초록", color: "#7ad487", reqDesc: "기본 제공" },
  { id: "sky", type: "skin", name: "하늘색", color: "#8cc8f2", reqAchievement: "a01", reqDesc: "업적 '첫 라벨 확인'" },
  { id: "sun", type: "skin", name: "해바라기", color: "#ffd25e", reqAchievement: "a06", reqDesc: "업적 '도감 한 장'" },
  { id: "rose", type: "skin", name: "분홍", color: "#f5a3b8", reqAchievement: "a12", reqDesc: "업적 '졸업식'" },
  { id: "none", type: "hat", name: "없음", reqDesc: "기본 제공" },
  { id: "sprout", type: "hat", name: "새싹", reqAchievement: "a01", reqDesc: "업적 '첫 라벨 확인'" },
  { id: "cap", type: "hat", name: "모자", reqAchievement: "a04", reqDesc: "업적 '열 가지 맛'" },
  { id: "ribbon", type: "hat", name: "리본", reqAchievement: "a15", reqDesc: "업적 '오답이 전시되다'" },
  { id: "crown", type: "hat", name: "졸업 왕관", reqAchievement: "a12", reqDesc: "업적 '졸업식'" },
  { id: "plant", type: "room", name: "화분", reqAchievement: "a04", reqDesc: "업적 '열 가지 맛'" },
  { id: "bin", type: "room", name: "분리수거함", reqDesc: "기본 제공" },
  { id: "lamp", type: "room", name: "스탠드", reqAchievement: "a02", reqDesc: "업적 '정정의 달인'" },
  { id: "window", type: "room", name: "창문", reqAchievement: "a22", reqDesc: "업적 '우리 집 회고'" },
  { id: "shelf", type: "room", name: "책선반", reqAchievement: "a18", reqDesc: "업적 '헷갈리는 것 정복'" },
  { id: "rug", type: "room", name: "러그", reqAchievement: "a09", reqDesc: "업적 '세 번의 다른 날'" },
  { id: "forest", type: "theme", name: "숲", reqDesc: "기본 제공" },
  { id: "sky", type: "theme", name: "하늘", reqAchievement: "a01", reqDesc: "업적 '첫 라벨 확인'" },
  { id: "sunset", type: "theme", name: "노을", reqAchievement: "a06", reqDesc: "업적 '도감 한 장'" },
];

export function evaluateAchievements(state: FeedbackDerivedState, prefs: UserPrefs): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const a of ACHIEVEMENTS) {
    out[a.id] = a.check(state, prefs);
  }
  return out;
}

export function isDecorUnlocked(d: DecorItem, unlockedMap: Record<string, boolean>): boolean {
  if (!d.reqAchievement) return true;
  return !!unlockedMap[d.reqAchievement];
}
