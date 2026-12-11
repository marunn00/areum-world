import type React from "react";
import { create } from "zustand";

export type TabId = "home" | "learn" | "rec" | "local" | "room";

export interface FeatureFlags {
  unboxingMode: boolean;
  piiAutoBlur: boolean;
  scaffolding4Stage: boolean;
  steamAchievements: boolean;
  regional3Layer: boolean;
  encryptedBackup: boolean;
}

export interface FeatureModule {
  id: string;
  name: string;
  description: string;
  flagKey?: keyof FeatureFlags;
  navItem?: {
    id: TabId;
    label: string;
    icon: "scan" | "log" | "rec" | "stats" | "game";
    order: number;
  };
  Component?: React.ComponentType;
}

interface AppUIState {
  activeTab: TabId;
  learnSeg: "book" | "craft" | "scans" | "quiz" | "mistakes" | "stats";
  recSeg: "rank" | "rate" | "nutri";
  toast: string | null;
  offline: boolean;
  flags: FeatureFlags;
  pendingScanId: string | null;
  setTab: (tab: TabId) => void;
  setLearnSeg: (seg: AppUIState["learnSeg"]) => void;
  setRecSeg: (seg: AppUIState["recSeg"]) => void;
  showToast: (msg: string) => void;
  setOffline: (v: boolean) => void;
  toggleFlag: (key: keyof FeatureFlags) => void;
  setPendingScanId: (id: string | null) => void;
}

let toastTimer: number | undefined;

export const useAppStore = create<AppUIState>((set) => ({
  activeTab: "home",
  learnSeg: "book",
  recSeg: "rank",
  toast: null,
  offline: typeof navigator !== "undefined" ? !navigator.onLine : false,
  flags: {
    unboxingMode: true,
    piiAutoBlur: true,
    scaffolding4Stage: true,
    steamAchievements: true,
    regional3Layer: true,
    encryptedBackup: true,
  },
  pendingScanId: null,
  setTab: (tab) => set({ activeTab: tab }),
  setLearnSeg: (learnSeg) => set({ learnSeg }),
  setRecSeg: (recSeg) => set({ recSeg }),
  showToast: (msg) => {
    set({ toast: msg });
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => set({ toast: null }), 2800);
  },
  setOffline: (v) => set({ offline: v }),
  toggleFlag: (key) => set((s) => ({ flags: { ...s.flags, [key]: !s.flags[key] } })),
  setPendingScanId: (id) => set({ pendingScanId: id }),
}));
