import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { DEFAULT_PREFS, type DomainEvent, type UserPrefs } from "@/domain/schemas";
import { deriveFeedbackState, type FeedbackDerivedState } from "@/domain/feedbackLoop";
import { ACHIEVEMENTS, evaluateAchievements } from "@/domain/achievements";
import { composeTodayBoard, deriveDailyState, type DailyState, type TodayBoard } from "@/domain/daily";
import { runLocalAgent, type AgentSnapshot } from "@/domain/agent";
import type { RegionalRuleRecord } from "@/domain/kb";
import { appendEvent, db, migrateV2ToV3 } from "./db";
import { findRegionalRule, loadRegionalRules, type RegionalRulesBundle } from "./regionalRules";
import { useAppStore } from "./featureRegistry";

export interface AppDataSnapshot {
  ready: boolean;
  events: DomainEvent[];
  prefs: UserPrefs;
  derived: FeedbackDerivedState;
  unlocked: Record<string, boolean>;
  regionalBundle: RegionalRulesBundle | null;
  publicRule: RegionalRuleRecord | null;
  daily: DailyState;
  board: TodayBoard;
  agent: AgentSnapshot;
}

const AppDataContext = createContext<AppDataSnapshot | null>(null);
let bootStarted = false;

export const AppDataProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const showToast = useAppStore((s) => s.showToast);
  const setOffline = useAppStore((s) => s.setOffline);
  const [regionalBundle, setRegionalBundle] = useState<RegionalRulesBundle | null>(null);
  const inFlightAchRef = useRef<Set<string>>(new Set());

  const events = useLiveQuery(() => db.events.toArray(), [], undefined);
  const prefsRow = useLiveQuery(() => db.kvState.get("user_prefs"), [], undefined);

  const prefs: UserPrefs = useMemo(() => {
    if (!prefsRow || !prefsRow.value || typeof prefsRow.value !== "object") {
      return DEFAULT_PREFS;
    }
    return { ...DEFAULT_PREFS, ...(prefsRow.value as Partial<UserPrefs>) };
  }, [prefsRow]);

  useEffect(() => {
    const onOnline = () => setOffline(false);
    const onOffline = () => setOffline(true);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    loadRegionalRules()
      .then((b) => setRegionalBundle(b))
      .catch(() => setRegionalBundle(null));

    if (!bootStarted) {
      bootStarted = true;
      migrateV2ToV3()
        .then((res) => {
          if (res.migrated && res.count > 0) {
            showToast(`이전 기록 ${res.count}건을 새 보관함으로 옮겼어요.`);
          }
        })
        .catch(() => {});
    }

    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [setOffline, showToast]);

  useEffect(() => {
    document.documentElement.dataset.theme = prefs.theme || "forest";
  }, [prefs.theme]);

  // 미루기 만료·외출 시간 창이 시각에 따라 바뀌므로 분 단위로 다시 계산한다.
  const [minuteTick, setMinuteTick] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setMinuteTick(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const safeEvents = events ?? [];
  const derived = useMemo(() => deriveFeedbackState(safeEvents, prefs), [safeEvents, prefs]);
  const daily = useMemo(() => deriveDailyState(safeEvents, minuteTick), [safeEvents, minuteTick]);
  const board = useMemo(() => composeTodayBoard(prefs, daily, minuteTick), [prefs, daily, minuteTick]);
  const unlocked = useMemo(() => evaluateAchievements(derived, prefs), [derived, prefs]);
  const publicRule = useMemo(
    () => findRegionalRule(regionalBundle, prefs.regionId),
    [regionalBundle, prefs.regionId]
  );
  const prevRule = useMemo(
    () => findRegionalRule(regionalBundle, daily.lastMove?.prevRegionId ?? null),
    [regionalBundle, daily.lastMove?.prevRegionId]
  );
  const topRegion = regionalBundle?.regions[0] ?? null;
  const agent = useMemo(
    () =>
      runLocalAgent({
        prefs,
        publicRule,
        prevRule,
        topRegion,
        derived,
        daily,
        board,
        nowTs: minuteTick,
      }),
    [prefs, publicRule, prevRule, topRegion, derived, daily, board, minuteTick]
  );

  // 앱 전체 단 1곳에서만 스팀식 도전과제 L0 기록 수행 (중복 방지 + 초기화/복원 시 정상 재동기화)
  useEffect(() => {
    if (events === undefined) return;
    const loggedInDb = new Set<string>();
    for (const ev of events) {
      if (ev.type === "ACHIEVEMENT_UNLOCKED") {
        loggedInDb.add(ev.payload.achievementId);
      }
    }
    // DB에 이미 반영된 항목은 in-flight 추적에서 해제
    for (const id of inFlightAchRef.current) {
      if (loggedInDb.has(id) || !unlocked[id]) {
        inFlightAchRef.current.delete(id);
      }
    }

    const newlyUnlocked = ACHIEVEMENTS.filter(
      (a) => unlocked[a.id] && !loggedInDb.has(a.id) && !inFlightAchRef.current.has(a.id)
    );
    if (!newlyUnlocked.length) return;

    newlyUnlocked.forEach((a) => inFlightAchRef.current.add(a.id));
    (async () => {
      for (const a of newlyUnlocked) {
        try {
          await appendEvent("ACHIEVEMENT_UNLOCKED", {
            achievementId: a.id,
            rarity: a.rarityEst,
            hidden: a.hidden,
          });
        } catch {
          inFlightAchRef.current.delete(a.id);
        }
      }
      if (newlyUnlocked.length === 1) {
        showToast(`도전과제 달성: ${newlyUnlocked[0].name} (${newlyUnlocked[0].reward})`);
      } else if (newlyUnlocked.length > 1) {
        showToast(`도전과제 ${newlyUnlocked.length}개를 달성했어요!`);
      }
    })();
  }, [events, unlocked, showToast]);

  const snapshot = useMemo<AppDataSnapshot>(
    () => ({
      ready: events !== undefined,
      events: safeEvents,
      prefs,
      derived,
      unlocked,
      regionalBundle,
      publicRule,
      daily,
      board,
      agent,
    }),
    [events, safeEvents, prefs, derived, unlocked, regionalBundle, publicRule, daily, board, agent]
  );

  return React.createElement(AppDataContext.Provider, { value: snapshot }, children);
};

export function useAppData(): AppDataSnapshot {
  const ctx = useContext(AppDataContext);
  if (!ctx) throw new Error("useAppData must be used inside AppDataProvider");
  return ctx;
}

