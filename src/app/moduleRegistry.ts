import React from "react";
import type { FeatureModule, TabId } from "@/core/featureRegistry";
import { homeModule } from "@/features/home";

// 홈 외 탭은 처음 누를 때 내려받는다(첫 화면 번들 축소).
const learnModule: FeatureModule = {
  id: "learn",
  name: "기록·학습",
  description: "스캔 기록 확인·정정, 복습 퀴즈와 미니게임, 오답 전시관, 통계·회고",
  navItem: { id: "learn", label: "기록·학습", icon: "log", order: 2 },
  Component: React.lazy(() => import("@/features/learn")),
};

const recModule: FeatureModule = {
  id: "rec",
  name: "영양 정보",
  description: "7대 포장 형태별 3D 실물 모형, 결측 0% 영양 기준치 시각화, 맞춤 추천과 대체품",
  navItem: { id: "rec", label: "영양 정보", icon: "rec", order: 3 },
  Component: React.lazy(() => import("@/features/rec")),
};

const localModule: FeatureModule = {
  id: "local",
  name: "동네·규칙",
  description: "시군구 공공 규칙과 우리 집 실제 배출 일정을 3단계로 확인해요.",
  flagKey: "regional3Layer",
  navItem: { id: "local", label: "동네·규칙", icon: "stats", order: 4 },
  Component: React.lazy(() => import("@/features/local")),
};

const roomModule: FeatureModule = {
  id: "room",
  name: "방·업적",
  description: "내 방 꾸미기, 졸업식, 도전과제, 백업과 설정을 한곳에서 관리해요.",
  navItem: { id: "room", label: "방·업적", icon: "game", order: 5 },
  Component: React.lazy(() => import("@/features/room")),
};

export const FEATURE_MODULES: FeatureModule[] = [
  homeModule,
  learnModule,
  recModule,
  localModule,
  roomModule,
].sort((a, b) => (a.navItem?.order ?? 99) - (b.navItem?.order ?? 99));

export function getModuleByTab(tab: TabId): FeatureModule {
  return FEATURE_MODULES.find((m) => m.navItem?.id === tab) ?? homeModule;
}
