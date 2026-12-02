import React from "react";
import { motion, type Transition } from "framer-motion";
import confetti from "canvas-confetti";

/**
 * 토스 앱 스타일 물리 스프링 파라미터: 과도한 바운스 없이 즉각적이고 부드럽게 안착
 */
export const TOSS_SPRING: Transition = {
  type: "spring",
  stiffness: 420,
  damping: 36,
  mass: 0.85,
};

export const TOSS_SHEET_SPRING: Transition = {
  type: "spring",
  stiffness: 380,
  damping: 34,
  mass: 0.9,
};

export const TOSS_FAST_EASE: Transition = {
  duration: 0.22,
  ease: [0.22, 1, 0.36, 1],
};

export const TossPageSlide: React.FC<{
  pageKey: string;
  direction: number;
  children: React.ReactNode;
}> = ({ pageKey, direction, children }) => (
  <motion.div
    key={pageKey}
    initial={{ opacity: 0, x: direction >= 0 ? 18 : -18 }}
    animate={{ opacity: 1, x: 0 }}
    exit={{ opacity: 0, x: direction >= 0 ? -12 : 12 }}
    transition={TOSS_FAST_EASE}
    style={{ willChange: "transform, opacity" }}
  >
    {children}
  </motion.div>
);

export const TossCard: React.FC<{
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}> = ({ className = "card", style, children }) => (
  <motion.section
    className={className}
    style={style}
    initial={{ opacity: 0, y: 10 }}
    animate={{ opacity: 1, y: 0 }}
    transition={TOSS_FAST_EASE}
  >
    {children}
  </motion.section>
);

export function fireGentleConfetti() {
  if (typeof window === "undefined") return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  try {
    void confetti({
      particleCount: 38,
      spread: 58,
      startVelocity: 28,
      origin: { y: 0.72 },
      colors: ["#3cbc6c", "#ffd25e", "#3e98e0", "#f58890"],
      disableForReducedMotion: true,
    });
  } catch {
    // ignore in headless or restricted canvas
  }
}
