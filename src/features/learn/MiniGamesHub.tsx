import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { appendEvent } from "@/core/db";
import { useAppData } from "@/core/useAppData";
import type { CategoryId } from "@/domain/schemas";
import { CATS, UNBOXING_PRESET } from "@/domain/kb";
import { BIN_FRIENDS, BIN_OF, BinSprite, ItemSprite, type ItemSpriteKey } from "@/shared/pixel/sprites";
import { TOSS_FAST_EASE, TOSS_SPRING, fireGentleConfetti } from "@/shared/motion/toss";

type GameId = "fall" | "ox" | "memory" | "unbox";
const GAMES: Array<{ id: GameId; label: string }> = [
  { id: "fall", label: "물건 받기" },
  { id: "ox", label: "OX 퀴즈" },
  { id: "memory", label: "짝 맞추기" },
  { id: "unbox", label: "택배 언박싱" },
];

function shuffle<T>(src: T[]): T[] {
  const list = [...src];
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

const bigBtn: React.CSSProperties = { minHeight: 56, fontSize: 22, fontWeight: 800 };

/* ───────── 게임 1: 떨어지는 물건 받기 ───────── */
const GAME_ITEMS: Array<{ sprite: ItemSpriteKey; label: string; category: CategoryId }> = [
  { sprite: "coffee", label: "커피 봉지", category: "vinyl" },
  { sprite: "pet", label: "투명 페트병", category: "pet" },
  { sprite: "delivery", label: "배달 용기", category: "plastic" },
  { sprite: "milk", label: "우유팩", category: "carton" },
  { sprite: "box", label: "택배상자", category: "paper" },
  { sprite: "can", label: "맥주캔", category: "can" },
  { sprite: "glass", label: "유리병", category: "glass" },
];
const ROUNDS = 8;
const FALL_MS = 5500;
const ARENA_H = 170;
const ITEM_H = 66;

function shuffledRounds() {
  return [...shuffle(GAME_ITEMS), GAME_ITEMS[Math.floor(Math.random() * GAME_ITEMS.length)]].slice(0, ROUNDS);
}

const FallGame: React.FC = () => {
  const { derived } = useAppData();
  const reduced = useMemo(
    () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
    []
  );
  const [rounds, setRounds] = useState<typeof GAME_ITEMS>([]);
  const [idx, setIdx] = useState(0);
  const [progress, setProgress] = useState(0);
  const [score, setScore] = useState(0);
  const [finished, setFinished] = useState(false);
  const [feedback, setFeedback] = useState("");
  const missedRef = useRef<Array<{ item: string; category: CategoryId }>>([]);
  const scoreRef = useRef(0);
  const playing = rounds.length > 0 && !finished;
  const current = playing ? rounds[idx] : null;

  const advance = useCallback(
    (ok: boolean, message: string) => {
      if (!current) return;
      if (ok) scoreRef.current += 1;
      else missedRef.current.push({ item: current.label, category: current.category });
      setScore(scoreRef.current);
      setFeedback(message);
      setProgress(0);
      if (idx + 1 >= rounds.length) {
        setFinished(true);
        void appendEvent("MINIGAME_FINISHED", { score: scoreRef.current, missedItems: missedRef.current });
        if (missedRef.current.length === 0) fireGentleConfetti();
      } else {
        setIdx(idx + 1);
      }
    },
    [current, idx, rounds.length]
  );

  useEffect(() => {
    if (!current || reduced) return;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / FALL_MS);
      setProgress(p);
      if (p >= 1) {
        advance(false, `'${current.label}'을(를) 놓쳤어요. 정답은 ${CATS[current.category].name}!`);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [current, reduced, advance]);

  function start() {
    missedRef.current = [];
    scoreRef.current = 0;
    setScore(0);
    setIdx(0);
    setProgress(0);
    setFinished(false);
    setFeedback("");
    setRounds(shuffledRounds());
  }

  function drop(bin: CategoryId) {
    if (!current) return;
    const ok = BIN_OF[current.category] === bin;
    advance(
      ok,
      ok ? `좋아요! '${current.label}' 정답이에요.` : `아쉬워요. '${current.label}'은(는) ${CATS[current.category].name}이에요.`
    );
  }

  return (
    <div>
      <div className="card-h">
        <span>떨어지는 물건 받기</span>
        <span className="pill ok">최고 {derived.gameBest}점</span>
      </div>
      <p className="sub-text">
        {reduced
          ? "움직임 줄이기 설정을 지켜서 물건이 떨어지지 않고 가만히 기다려요. 천천히 골라 보세요."
          : "물건이 바닥에 닿기 전에 맞는 통을 눌러 주세요."}
      </p>
      <div className="game-arena" aria-live="polite">
        {current && (
          <div className="falling-item" style={{ top: reduced ? 12 : 4 + progress * (ARENA_H - ITEM_H - 8) }}>
            <ItemSprite name={current.sprite} />
            <span>{current.label}</span>
          </div>
        )}
        {!playing && (
          <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", textAlign: "center", padding: 12 }}>
            <div>
              {finished ? (
                <>
                  <b>게임 끝! {ROUNDS}문제 중 {score}점</b>
                  <p className="tiny">
                    {missedRef.current.length
                      ? `헷갈렸던 물건: ${missedRef.current.map((m) => m.item).join(", ")}`
                      : "하나도 놓치지 않았어요!"}
                  </p>
                </>
              ) : (
                <b>준비되면 시작을 눌러 주세요</b>
              )}
            </div>
          </div>
        )}
      </div>
      {playing && (
        <p className="tiny">
          {idx + 1}/{ROUNDS}번째 · 점수 {score}점 {feedback && `· ${feedback}`}
        </p>
      )}
      {finished && feedback && <p className="tiny">{feedback}</p>}
      <div className="yard-bins" style={{ gridTemplateColumns: "repeat(7, minmax(0, 1fr))" }}>
        {BIN_FRIENDS.map((b) => (
          <button
            key={b.k}
            type="button"
            className="bin-btn"
            style={{ minHeight: 68 }}
            disabled={!playing}
            onClick={() => drop(b.k)}
            aria-label={`${b.short} 통에 넣기`}
          >
            <BinSprite colors={b.c} />
            <span className="bin-lbl">{b.short}</span>
          </button>
        ))}
      </div>
      <button type="button" className="btn pri" style={{ width: "100%", marginTop: 10 }} onClick={start}>
        {playing ? "처음부터 다시" : finished ? "한 번 더 하기" : "게임 시작"}
      </button>
    </div>
  );
};

/* ───────── 게임 2: OX 스피드 퀴즈 ───────── */
interface OxQ {
  text: string;
  truth: boolean;
  real: CategoryId;
  claim: CategoryId;
  why: string;
}
const OX_QUESTIONS: OxQ[] = [
  { text: "치킨 뼈는 음식물 쓰레기다", truth: false, real: "general", claim: "food", why: "뼈는 사료·퇴비로 쓰기 어려워 일반(종량제) 쓰레기예요." },
  { text: "영수증은 종이로 버린다", truth: false, real: "general", claim: "paper", why: "감열지 영수증은 재활용이 안 돼서 종량제예요." },
  { text: "우유팩은 일반 종이와 함께 버린다", truth: false, real: "carton", claim: "paper", why: "우유팩은 종이팩 전용 수거함에 따로 모아요." },
  { text: "택배 보냉상자(은박)는 종량제로 버린다", truth: true, real: "general", claim: "general", why: "안감을 떼어 낼 수 없으면 종량제가 맞아요." },
  { text: "커피 봉지는 비닐로 버린다", truth: true, real: "vinyl", claim: "vinyl", why: "속을 비우고 털어 내면 비닐류로 배출해요." },
  { text: "투명 페트병은 라벨을 떼고 버린다", truth: true, real: "pet", claim: "pet", why: "라벨을 떼고 찌그러뜨려 투명페트 전용으로 내놓아요." },
  { text: "깨진 유리는 병류로 버린다", truth: false, real: "general", claim: "glass", why: "깨진 유리는 신문지 등에 싸서 별도로 버려야 해요." },
  { text: "젤 아이스팩은 하수구에 버려도 된다", truth: false, real: "general", claim: "special", why: "하수구는 절대 안 돼요. 전용 수거함이나 종량제로 버려요." },
];

const OxGame: React.FC = () => {
  const [questions, setQuestions] = useState(() => shuffle(OX_QUESTIONS));
  const [idx, setIdx] = useState(0);
  const [picked, setPicked] = useState<boolean | null>(null);
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [bestCombo, setBestCombo] = useState(0);
  const [finished, setFinished] = useState(false);
  const missedRef = useRef<Array<{ item: string; category: CategoryId }>>([]);
  const q = questions[idx];

  async function answer(says: boolean) {
    if (picked !== null || finished) return;
    const ok = says === q.truth;
    setPicked(says);
    setScore((v) => v + (ok ? 1 : 0));
    const nextCombo = ok ? combo + 1 : 0;
    setCombo(nextCombo);
    setBestCombo((b) => Math.max(b, nextCombo));
    if (!ok) missedRef.current.push({ item: q.text, category: q.real });
    const chosenCat: CategoryId = ok ? q.real : q.claim !== q.real ? q.claim : q.real === "general" ? "food" : "general";
    await appendEvent("QUIZ_ATTEMPTED", {
      item: q.text,
      category: q.real,
      chosenCat,
      correct: ok,
      withoutHint: true,
      source: "minigame",
    });
  }

  function next() {
    if (idx + 1 >= questions.length) {
      setFinished(true);
      void appendEvent("MINIGAME_FINISHED", { score, missedItems: missedRef.current });
      if (missedRef.current.length === 0) fireGentleConfetti();
      return;
    }
    setIdx(idx + 1);
    setPicked(null);
  }

  function restart() {
    missedRef.current = [];
    setQuestions(shuffle(OX_QUESTIONS));
    setIdx(0);
    setPicked(null);
    setScore(0);
    setCombo(0);
    setBestCombo(0);
    setFinished(false);
  }

  if (finished) {
    return (
      <div>
        <div className="card-h">OX 스피드 퀴즈 끝!</div>
        <p style={{ font: "700 18px/1.4 var(--f-ui)", margin: "6px 0" }}>
          {questions.length}문제 중 {score}문제 정답 · 최고 {bestCombo}콤보
        </p>
        <p className="tiny">
          {missedRef.current.length ? `헷갈렸던 문제: ${missedRef.current.map((m) => m.item).join(" / ")}` : "전부 맞혔어요. 대단해요!"}
        </p>
        <button type="button" className="btn pri" style={{ width: "100%", minHeight: 44 }} onClick={restart}>
          한 번 더 하기
        </button>
      </div>
    );
  }

  return (
    <div>
      <div className="card-h">
        <span>OX 스피드 퀴즈</span>
        <span className="pill info">{combo >= 2 ? `🔥 ${combo}콤보` : `${idx + 1}/${questions.length}`}</span>
      </div>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={idx}
          initial={{ opacity: 0, x: 16 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -16 }}
          transition={TOSS_FAST_EASE}
          style={{ font: "700 18px/1.5 var(--f-ui)", margin: "10px 0 14px", minHeight: 54, overflowWrap: "anywhere" }}
        >
          {q.text}
        </motion.div>
      </AnimatePresence>
      <div className="grid-2" style={{ gap: 10 }}>
        {[true, false].map((v) => {
          const right = picked !== null && v === q.truth;
          const wrong = picked === v && v !== q.truth;
          return (
            <motion.button
              key={String(v)}
              type="button"
              className={`btn ${right ? "pri" : ""}`}
              style={{ ...bigBtn, ...(wrong ? { background: "#fdeceb", color: "var(--red-d)" } : {}) }}
              whileTap={{ scale: 0.95 }}
              transition={TOSS_SPRING}
              disabled={picked !== null}
              onClick={() => answer(v)}
              aria-label={v ? "맞아요 (O)" : "아니에요 (X)"}
            >
              {v ? "O" : "X"}
            </motion.button>
          );
        })}
      </div>
      <AnimatePresence>
        {picked !== null && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={TOSS_FAST_EASE}
            className={picked === q.truth ? "tiny" : "caution-box"}
            role="status"
            style={{ marginTop: 10 }}
          >
            <b>{picked === q.truth ? "정답!" : "아쉬워요."}</b> {q.why}
          </motion.div>
        )}
      </AnimatePresence>
      {picked !== null && (
        <button type="button" className="btn pri" style={{ width: "100%", minHeight: 44, marginTop: 10 }} onClick={next}>
          {idx + 1 >= questions.length ? "결과 보기" : "다음 문제"}
        </button>
      )}
    </div>
  );
};

/* ───────── 게임 3: 분리배출 짝 맞추기 ───────── */
const PAIRS: Array<{ key: string; sprite: ItemSpriteKey; item: string; bin: string }> = [
  { key: "coffee", sprite: "coffee", item: "커피 봉지", bin: "비닐" },
  { key: "pet", sprite: "pet", item: "페트병", bin: "투명페트" },
  { key: "delivery", sprite: "delivery", item: "배달 용기", bin: "플라스틱" },
  { key: "milk", sprite: "milk", item: "우유팩", bin: "종이팩" },
  { key: "box", sprite: "box", item: "택배상자", bin: "종이" },
  { key: "can", sprite: "can", item: "음료 캔", bin: "캔·고철" },
];
interface MemCard {
  id: string;
  pair: string;
  kind: "item" | "bin";
}
const buildDeck = (): MemCard[] =>
  shuffle(
    PAIRS.flatMap((p) => [
      { id: `${p.key}-i`, pair: p.key, kind: "item" as const },
      { id: `${p.key}-b`, pair: p.key, kind: "bin" as const },
    ])
  );

const MemoryGame: React.FC = () => {
  const reduced = useReducedMotion();
  const [deck, setDeck] = useState(buildDeck);
  const [open, setOpen] = useState<string[]>([]);
  const [matched, setMatched] = useState<string[]>([]);
  const [moves, setMoves] = useState(0);
  const [locked, setLocked] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const done = matched.length === PAIRS.length;

  useEffect(() => () => window.clearTimeout(timer.current), []);

  useEffect(() => {
    if (!done) return;
    void appendEvent("MINIGAME_FINISHED", { score: PAIRS.length, missedItems: [] });
    fireGentleConfetti();
  }, [done]);

  function flip(card: MemCard) {
    if (locked || open.includes(card.id) || matched.includes(card.pair)) return;
    const nextOpen = [...open, card.id];
    setOpen(nextOpen);
    if (nextOpen.length < 2) return;
    setMoves((m) => m + 1);
    const [a, b] = nextOpen.map((id) => deck.find((c) => c.id === id)!);
    if (a.pair === b.pair) {
      setMatched((m) => [...m, a.pair]);
      setOpen([]);
    } else {
      setLocked(true);
      timer.current = window.setTimeout(() => {
        setOpen([]);
        setLocked(false);
      }, 800);
    }
  }

  function restart() {
    window.clearTimeout(timer.current);
    setDeck(buildDeck());
    setOpen([]);
    setMatched([]);
    setMoves(0);
    setLocked(false);
  }

  return (
    <div>
      <div className="card-h">
        <span>분리배출 짝 맞추기</span>
        <span className="pill info">{moves}번 뒤집음</span>
      </div>
      <p className="sub-text">물건 카드와 알맞은 분리배출 이름 카드를 짝지어 보세요.</p>
      <div className="memory-grid">
        {deck.map((c) => {
          const p = PAIRS.find((x) => x.key === c.pair)!;
          const isMatched = matched.includes(c.pair);
          const faceUp = isMatched || open.includes(c.id);
          return (
            <motion.button
              key={c.id}
              type="button"
              className={`memory-card ${faceUp ? "" : "face-down"} ${isMatched ? "matched" : ""}`}
              style={{ minHeight: 76, minWidth: 0, border: 0 }}
              animate={reduced ? undefined : { rotateY: faceUp ? 0 : 180, scale: isMatched ? 1.03 : 1 }}
              whileTap={{ scale: 0.95 }}
              transition={TOSS_SPRING}
              onClick={() => flip(c)}
              aria-label={faceUp ? (c.kind === "item" ? p.item : p.bin) : "뒤집지 않은 카드"}
            >
              {faceUp ? (
                c.kind === "item" ? (
                  <>
                    <span style={{ width: 36, height: 36, display: "block" }}>
                      <ItemSprite name={p.sprite} />
                    </span>
                    <span>{p.item}</span>
                  </>
                ) : (
                  <span style={{ fontSize: 14 }}>{p.bin}</span>
                )
              ) : (
                <span aria-hidden="true" style={{ fontSize: 22, transform: reduced ? undefined : "scaleX(-1)" }}>?</span>
              )}
            </motion.button>
          );
        })}
      </div>
      <AnimatePresence>
        {done && (
          <motion.p
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={TOSS_FAST_EASE}
            className="tiny"
            role="status"
          >
            <b>모두 맞혔어요!</b> {moves}번 만에 6쌍을 완성했어요.
          </motion.p>
        )}
      </AnimatePresence>
      <button type="button" className="btn pri" style={{ width: "100%", minHeight: 44 }} onClick={restart}>
        {done ? "한 번 더 하기" : "다시 섞기"}
      </button>
    </div>
  );
};

/* ───────── 게임 4: 택배 언박싱 분해 ───────── */
const UNBOX_ANSWER: Record<string, CategoryId> = {
  "ub-box": "paper",
  "ub-tape": "general",
  "ub-bubble": "vinyl",
  "ub-ice": "general",
  "ub-cooler": "general",
  "ub-styro": "styro",
};
const UNBOX_BINS: CategoryId[] = ["paper", "vinyl", "styro", "general"];

const UnboxGame: React.FC = () => {
  const [items, setItems] = useState(() => shuffle(UNBOXING_PRESET));
  const [idx, setIdx] = useState(0);
  const [score, setScore] = useState(0);
  const [feedback, setFeedback] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [started, setStarted] = useState(false);
  const [finished, setFinished] = useState(false);
  const startRef = useRef(0);
  const scoreRef = useRef(0);
  const missedRef = useRef<Array<{ item: string; category: CategoryId }>>([]);
  const current = started && !finished ? items[idx] : null;

  useEffect(() => {
    if (!started || finished) return;
    const t = window.setInterval(() => setElapsed(Math.floor((Date.now() - startRef.current) / 1000)), 250);
    return () => window.clearInterval(t);
  }, [started, finished]);

  function start() {
    setItems(shuffle(UNBOXING_PRESET));
    scoreRef.current = 0;
    missedRef.current = [];
    startRef.current = Date.now();
    setIdx(0);
    setScore(0);
    setElapsed(0);
    setFeedback("");
    setFinished(false);
    setStarted(true);
  }

  function choose(bin: CategoryId) {
    if (!current) return;
    const right = UNBOX_ANSWER[current.id];
    const ok = bin === right;
    if (ok) scoreRef.current += 1;
    else missedRef.current.push({ item: current.label, category: right });
    setScore(scoreRef.current);
    setFeedback(ok ? `정답! ${current.hint}` : `정답은 '${CATS[right].short}'이에요. ${current.hint}`);
    if (idx + 1 >= items.length) {
      setElapsed(Math.floor((Date.now() - startRef.current) / 1000));
      setFinished(true);
      void appendEvent("MINIGAME_FINISHED", { score: scoreRef.current, missedItems: missedRef.current });
      if (missedRef.current.length === 0) fireGentleConfetti();
    } else {
      setIdx(idx + 1);
    }
  }

  const accuracy = idx + (finished ? 1 : 0) > 0 ? Math.round((score / (idx + (finished ? 1 : 0))) * 100) : 0;

  return (
    <div>
      <div className="card-h">
        <span>택배 언박싱 분해</span>
        <span className="pill info">{elapsed}초 · 정확도 {accuracy}%</span>
      </div>
      <p className="sub-text">택배 상자에서 나온 물건을 빠르게 알맞은 통에 넣어 보세요.</p>
      <div style={{ position: "relative", height: 112, margin: "6px 0 10px" }}>
        {[2, 1].map((n) => {
          const it = current && items[idx + n];
          return it ? (
            <div
              key={it.id}
              className="card"
              aria-hidden="true"
              style={{ position: "absolute", left: 0, right: 0, top: n * 8, height: 96, margin: 0, opacity: 0.5 - n * 0.1, transform: `scale(${1 - n * 0.04})` }}
            />
          ) : null;
        })}
        <AnimatePresence mode="popLayout" initial={false}>
          {current ? (
            <motion.div
              key={current.id}
              className="card"
              initial={{ opacity: 0, y: -24, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, x: 40 }}
              transition={TOSS_SPRING}
              style={{ position: "absolute", left: 0, right: 0, top: 0, height: 96, margin: 0, display: "grid", placeItems: "center", textAlign: "center" }}
            >
              <div>
                <div aria-hidden="true" style={{ fontSize: 30 }}>📦</div>
                <b style={{ overflowWrap: "anywhere" }}>{current.label}</b>
                <p className="tiny" style={{ margin: 0 }}>{idx + 1}/{items.length}번째 물건</p>
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="idle"
              className="card"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={TOSS_FAST_EASE}
              style={{ position: "absolute", left: 0, right: 0, top: 0, height: 96, margin: 0, display: "grid", placeItems: "center", textAlign: "center" }}
            >
              {finished ? (
                <div>
                  <b>{items.length}개 중 {score}개 정답</b>
                  <p className="tiny" style={{ margin: 0 }}>
                    {elapsed}초 · 정확도 {accuracy}%
                  </p>
                </div>
              ) : (
                <b>시작하면 상자가 열려요</b>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      {feedback && (
        <p className="tiny" role="status" style={{ minHeight: 34 }}>
          {feedback}
        </p>
      )}
      <div className="grid-2" style={{ gap: 8 }}>
        {UNBOX_BINS.map((c) => (
          <motion.button
            key={c}
            type="button"
            className="btn"
            style={{ minHeight: 52 }}
            whileTap={{ scale: 0.95 }}
            transition={TOSS_SPRING}
            disabled={!current}
            onClick={() => choose(c)}
          >
            <span aria-hidden="true">{CATS[c].icon}</span> {CATS[c].short}
          </motion.button>
        ))}
      </div>
      <button type="button" className="btn pri" style={{ width: "100%", minHeight: 44, marginTop: 10 }} onClick={start}>
        {current ? "처음부터 다시" : finished ? "한 번 더 하기" : "상자 열기"}
      </button>
    </div>
  );
};

/* ───────── 허브 ───────── */
export const MiniGamesHub: React.FC = () => {
  const [game, setGame] = useState<GameId>("fall");
  return (
    <section className="card" style={{ minWidth: 0, overflow: "hidden" }}>
      <div className="seg-bar" role="tablist" aria-label="미니게임 선택">
        {GAMES.map((g) => (
          <button
            key={g.id}
            type="button"
            role="tab"
            aria-selected={game === g.id}
            className={`seg-btn ${game === g.id ? "on" : ""}`}
            style={{ minHeight: 44, flex: "1 0 auto" }}
            onClick={() => setGame(g.id)}
          >
            {g.label}
          </button>
        ))}
      </div>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={game}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={TOSS_FAST_EASE}
          style={{ marginTop: 12, minWidth: 0 }}
        >
          {game === "fall" && <FallGame />}
          {game === "ox" && <OxGame />}
          {game === "memory" && <MemoryGame />}
          {game === "unbox" && <UnboxGame />}
        </motion.div>
      </AnimatePresence>
    </section>
  );
};
