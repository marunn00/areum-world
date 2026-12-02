import React, { useEffect, useMemo, useState } from "react";
import type { FeatureModule } from "@/core/featureRegistry";
import { useAppStore } from "@/core/featureRegistry";
import { useAppData } from "@/core/useAppData";
import { appendEvent, updatePrefs } from "@/core/db";
import type { CategoryId } from "@/domain/schemas";
import { CATS } from "@/domain/kb";
import { checkRuleConflict, dayKey, type MaterializedScan } from "@/domain/feedbackLoop";
import { computeCategoryShares, computeECE, computeLast14Days } from "@/domain/stats";
import { AnimatePresence, motion } from "framer-motion";
import { TOSS_FAST_EASE, TossCard } from "@/shared/motion/toss";
import { MiniGamesHub } from "./MiniGamesHub";
import { BottomSheet } from "@/shared/ui/BottomSheet";
import { BlobThumb } from "@/shared/ui/BlobThumb";

type Seg = "scans" | "quiz" | "mistakes" | "stats";
const SEGS: Array<{ id: Seg; label: string }> = [
  { id: "scans", label: "기록" },
  { id: "quiz", label: "퀴즈·게임" },
  { id: "mistakes", label: "오답관" },
  { id: "stats", label: "통계·회고" },
];

const QUIZ_CATS: CategoryId[] = ["vinyl", "pet", "plastic", "paper", "carton", "can", "general"];
const TIER_VIEW = {
  gold: { icon: "🥇", label: "금", cls: "ok" },
  silver: { icon: "🥈", label: "은", cls: "info" },
  bronze: { icon: "🥉", label: "동", cls: "warn" },
} as const;

const pct = (v: number | null) => (v == null ? "아직 기록이 없어요" : `${Math.round(v * 100)}%`);
const fmtDate = (ts: number) => new Date(ts).toLocaleDateString("ko-KR", { month: "long", day: "numeric" });
const fmtDateTime = (ts: number) =>
  new Date(ts).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });

const STATUS_VIEW: Record<MaterializedScan["status"], { label: string; cls: string }> = {
  unconfirmed: { label: "확인 전", cls: "warn" },
  confirmed: { label: "맞아요 확인", cls: "ok" },
  corrected: { label: "직접 고침", cls: "info" },
};

/* ───────── 스캔 기록 ───────── */
const ScansSeg: React.FC = () => {
  const { derived } = useAppData();
  const showToast = useAppStore((s) => s.showToast);
  const [sheetScan, setSheetScan] = useState<MaterializedScan | null>(null);
  const [notice, setNotice] = useState<{ scanId: string; reason: string; officialCat: CategoryId } | null>(null);
  const [limit, setLimit] = useState(30);

  async function correctScan(scan: MaterializedScan, chosen: CategoryId) {
    const conflict = checkRuleConflict(scan.inputText || scan.item, chosen, scan.contamination);
    await appendEvent("LABEL_CORRECTED", {
      scanId: scan.id,
      fromCat: scan.predictedCategory,
      toCat: chosen,
      conflictWithRule: conflict.conflict,
    });
    if (conflict.conflict && conflict.officialCat) {
      await appendEvent("RULE_CONFLICT_DETECTED", {
        scanId: scan.id,
        item: scan.item,
        userCat: chosen,
        officialCat: conflict.officialCat,
        reason: conflict.reason,
      });
      setNotice({ scanId: scan.id, reason: conflict.reason, officialCat: conflict.officialCat });
      showToast("공식 분리배출 지침과 다른 선택이에요. 안내를 확인해 주세요.");
    } else {
      setNotice(null);
      showToast(`'${CATS[chosen].name}'으로 알려 주셔서 고마워요!`);
    }
    setSheetScan(null);
  }

  if (!derived.scans.length) {
    return (
      <section className="card">
        <div className="card-h">아직 스캔 기록이 없어요</div>
        <p className="sub-text" style={{ marginBottom: 0 }}>
          홈·스캔 탭에서 물건을 찍거나 입력하면 여기에 차곡차곡 쌓여요.
        </p>
      </section>
    );
  }

  return (
    <div>
      {derived.scans.slice(0, limit).map((s) => {
        const needsAttention = (s.hold && s.status === "unconfirmed") || s.conflictWithRule;
        const st = s.conflictWithRule
          ? { label: "공식 지침과 달라요", cls: "warn" }
          : s.hold && s.status === "unconfirmed"
            ? { label: "직접 골라 주세요", cls: "warn" }
            : s.status === "corrected"
              ? STATUS_VIEW.corrected
              : { label: "자동 분류됨", cls: "ok" };
        const ref = s.finalCategory ? CATS[s.finalCategory].officialRefs[0] : null;
        return (
          <section key={s.id} className={`card ${needsAttention ? "hold" : ""}`}>
            <div className="row nowrap" style={{ alignItems: "flex-start" }}>
              <BlobThumb blobId={s.blobId} />
              <div className="sp">
                <div className="card-h" style={{ marginBottom: 4 }}>
                  <span style={{ minWidth: 0 }}>{s.item}</span>
                  <span className={`pill ${st.cls}`} style={{ flexShrink: 0 }}>{st.label}</span>
                </div>
                <p className="tiny" style={{ margin: 0 }}>
                  {fmtDateTime(s.ts)} ·{" "}
                  {s.finalCategory ? `${CATS[s.finalCategory].icon} ${CATS[s.finalCategory].name}` : "분류 보류"}
                  {s.finalCategory && ` · 확신도 ${Math.round(s.confidence * 100)}%`}
                </p>
              </div>
            </div>
            {notice?.scanId === s.id && (
              <div className="caution-box" role="alert">
                <b>잠깐, 공식 지침과 달라요.</b> 고르신 분류를 그대로 맞다고 하기보다 공식 안내를 먼저 알려 드릴게요.
                <br />
                {notice.reason}
              </div>
            )}
            <div className="row" style={{ marginTop: 10, alignItems: "center" }}>
              {needsAttention ? (
                <button type="button" className="btn pri sp" style={{ minHeight: 44 }} onClick={() => setSheetScan(s)}>
                  {s.conflictWithRule ? "분류 다시 고르기" : "분류 직접 고르기"}
                </button>
              ) : (
                <>
                  <button type="button" className="btn" style={{ minHeight: 44, fontSize: 13 }} onClick={() => setSheetScan(s)}>
                    분류 수정
                  </button>
                  {ref && (
                    <a
                      className="tiny sp"
                      href={ref.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ display: "inline-flex", alignItems: "center", minHeight: 44, margin: 0, textDecoration: "underline", overflowWrap: "anywhere" }}
                    >
                      {ref.org} · {ref.label} ↗
                    </a>
                  )}
                </>
              )}
            </div>
          </section>
        );
      })}
      {derived.scans.length > limit && (
        <button type="button" className="btn" style={{ width: "100%" }} onClick={() => setLimit((v) => v + 30)}>
          더 보기
        </button>
      )}

      <BottomSheet open={!!sheetScan} title="어느 통이 맞나요?" onClose={() => setSheetScan(null)}>
        {sheetScan && (
          <div>
            <p className="sub-text">
              '{sheetScan.item}'이(가) 들어갈 통을 골라 주세요. 공식 지침과 다르면 솔직하게 알려 드릴게요.
            </p>
            <div className="chips">
              {(Object.keys(CATS) as CategoryId[]).map((c) => (
                <button key={c} type="button" className="chip" onClick={() => correctScan(sheetScan, c)}>
                  <span aria-hidden="true">{CATS[c].icon}</span>
                  <span>{CATS[c].short}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </BottomSheet>
    </div>
  );
};

/* ───────── 복습 퀴즈 & 미니게임 ───────── */
interface QuizCard {
  item: string;
  cat: CategoryId;
  reason: string;
  options: CategoryId[];
}

const QuizSeg: React.FC = () => {
  const { derived } = useAppData();
  const [doneItems, setDoneItems] = useState<string[]>([]);
  const [picked, setPicked] = useState<CategoryId | null>(null);

  const [card, setCard] = useState<QuizCard | null>(null);

  useEffect(() => {
    if (card) return;
    const q = derived.reviewQueue.find((r) => !doneItems.includes(r.item));
    if (!q) return;
    const distractors = QUIZ_CATS.filter((c) => c !== q.cat).slice(0, 2);
    setCard({ item: q.item, cat: q.cat, reason: q.reason, options: [q.cat, ...distractors].sort() });
  }, [card, derived.reviewQueue, doneItems]);

  async function answer(chosen: CategoryId) {
    if (!card || picked) return;
    setPicked(chosen);
    await appendEvent("QUIZ_ATTEMPTED", {
      item: card.item,
      category: card.cat,
      chosenCat: chosen,
      correct: chosen === card.cat,
      withoutHint: true,
      source: "review_quiz",
    });
  }

  function next() {
    if (card) setDoneItems((d) => [...d, card.item]);
    setPicked(null);
    setCard(null);
  }

  const tiers = Object.values(derived.cardTiers)
    .filter((t) => t.tier !== "none")
    .sort((a, b) => b.days - a.days);

  return (
    <div>
      <TossCard>
        <div className="card-h">
          <span>오늘의 복습 1문제</span>
          <span className="pill info">힌트 없이 도전</span>
        </div>
        {card ? (
          <>
            <p className="sub-text">{card.reason}</p>
            <div style={{ font: "700 18px/1.4 var(--f-ui)", margin: "6px 0 12px" }}>'{card.item}'은(는) 어디에 버릴까요?</div>
            <div className="chips">
              {card.options.map((c) => {
                const right = picked && c === card.cat;
                const wrong = picked === c && c !== card.cat;
                return (
                  <button
                    key={c}
                    type="button"
                    className={`chip ${right ? "on" : ""}`}
                    style={{ minHeight: 44, ...(wrong ? { background: "#fdeceb", color: "var(--red-d)" } : {}) }}
                    disabled={!!picked}
                    onClick={() => answer(c)}
                  >
                    <span aria-hidden="true">{CATS[c].icon}</span>
                    <span>{CATS[c].name}</span>
                  </button>
                );
              })}
            </div>
            {picked && (
              <div className={picked === card.cat ? "tiny" : "caution-box"} role="status" style={{ marginTop: 10 }}>
                {picked === card.cat
                  ? "정답이에요! 스스로 맞혔어요."
                  : `정답은 '${CATS[card.cat].name}'이에요. 오답 전시관에서 다시 볼 수 있어요.`}
              </div>
            )}
            {picked && (
              <button type="button" className="btn pri" style={{ width: "100%", marginTop: 10 }} onClick={next}>
                다음 문제
              </button>
            )}
          </>
        ) : (
          <p className="sub-text" style={{ marginBottom: 0 }}>
            오늘 준비된 복습을 모두 마쳤어요. 수고했어요!
          </p>
        )}
      </TossCard>

      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ ...TOSS_FAST_EASE, delay: 0.05 }}
        style={{ minWidth: 0 }}
      >
        <MiniGamesHub />
      </motion.div>

      <TossCard>
        <div className="card-h">
          <span>내 카드 등급</span>
        </div>
        <p className="tiny" style={{ marginTop: 0 }}>서로 다른 날 3·5·7번 맞히면 동·은·금으로 올라가요.</p>
        {tiers.length ? (
          <div className="chips">
            {tiers.map((t) => {
              const v = TIER_VIEW[t.tier as keyof typeof TIER_VIEW];
              return (
                <span key={t.item} className={`pill ${v.cls}`} style={{ minHeight: 28 }}>
                  {v.icon} {t.item} · {v.label} · {t.days}일
                </span>
              );
            })}
          </div>
        ) : (
          <p className="sub-text" style={{ marginBottom: 0 }}>아직 승급한 카드가 없어요. 복습을 이어가 볼까요?</p>
        )}
      </TossCard>
    </div>
  );
};

/* ───────── 오답 전시관 ───────── */
const MistakesSeg: React.FC = () => {
  const { derived } = useAppData();
  return (
    <div>
      <section className="card">
        <div className="card-h">오답 전시관</div>
        <p className="sub-text">틀린 건 부끄러운 게 아니라 다음에 더 잘 맞히는 단서예요.</p>
        {derived.mistakeExhibition.length ? (
          derived.mistakeExhibition.map((m) => (
            <div key={`${m.item}-${m.ts}`} className="row nowrap" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
              <div className="sp">
                <b>{m.item}</b>
                <p className="tiny" style={{ margin: 0 }}>
                  {m.fromCat ? CATS[m.fromCat].short : "보류"} → <b>{CATS[m.toCat].name}</b> · {fmtDate(m.ts)}
                </p>
              </div>
              <span className="pill ok">고쳐서 배웠어요</span>
            </div>
          ))
        ) : (
          <p className="sub-text" style={{ marginBottom: 0 }}>아직 전시할 오답이 없어요.</p>
        )}
      </section>

      <section className="card">
        <div className="card-h">공식 지침과 달랐던 선택</div>
        <p className="sub-text">내 선택이 공식 안내와 달랐던 경우예요. 공식 안내를 기준으로 다시 확인해 보세요.</p>
        {derived.conflicts.length ? (
          derived.conflicts.map((c) => (
            <div key={c.id} className="caution-box">
              <b>{c.item}</b> · 내 선택 {CATS[c.userCat].name} → 공식 {CATS[c.officialCat].name}
              <br />
              {c.reason}
              <p className="tiny" style={{ marginBottom: 0 }}>{fmtDate(c.ts)}</p>
            </div>
          ))
        ) : (
          <p className="sub-text" style={{ marginBottom: 0 }}>충돌한 기록이 없어요.</p>
        )}
      </section>
    </div>
  );
};

/* ───────── 통계·회고 ───────── */
const StatsSeg: React.FC = () => {
  const { derived, prefs } = useAppData();
  const showToast = useAppStore((s) => s.showToast);
  const [reviewOpen, setReviewOpen] = useState(false);

  const days = useMemo(() => computeLast14Days(derived.scans), [derived.scans]);
  const shares = useMemo(() => computeCategoryShares(derived.scans), [derived.scans]);
  const ece = useMemo(() => computeECE(derived.scans), [derived.scans]);
  const maxTotal = Math.max(1, ...days.map((d) => d.total));
  const weekAgo = Date.now() - 7 * 864e5;
  const weekScans = derived.scans.filter((s) => s.ts >= weekAgo);
  const seen = prefs.weeklyReviewSeenAt != null && dayKey(prefs.weeklyReviewSeenAt) === dayKey(Date.now());

  async function closeReview() {
    await updatePrefs({ weeklyReviewSeenAt: Date.now() });
    setReviewOpen(false);
    showToast("이번 주 회고를 확인했어요.");
  }

  const W = 336;
  const H = 120;
  const bw = W / days.length;

  return (
    <div>
      <section className="card">
        <div className="card-h">
          <span>이번 주 우리 집 회고</span>
          {seen && <span className="pill ok">오늘 확인함</span>}
        </div>
        <p className="sub-text">
          {prefs.weeklyReviewSeenAt ? `마지막 확인: ${fmtDate(prefs.weeklyReviewSeenAt)}` : "아직 열어 보지 않았어요."}
        </p>
        <button type="button" className="btn pri" style={{ width: "100%" }} onClick={() => setReviewOpen(true)}>
          이번 주 우리 집 회고 열기
        </button>
      </section>

      <section className="card">
        <div className="card-h">나의 학습 지표</div>
        <div className="grid-2">
          <div>
            <b>{pct(derived.um2IndependentAcc)}</b>
            <p className="tiny" style={{ margin: 0 }}>도움 없이 맞힌 비율 (UM2)</p>
          </div>
          <div>
            <b>{pct(derived.um5HelpDependency)}</b>
            <p className="tiny" style={{ margin: 0 }}>안내에 기댄 비율 (UM5) · 낮을수록 스스로 해요</p>
          </div>
          <div>
            <b>{derived.weeklyActiveDays}일</b>
            <p className="tiny" style={{ margin: 0 }}>이번 주 활동한 날</p>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="card-h">최근 14일 확인 횟수</div>
        <svg viewBox={`0 0 ${W} ${H + 18}`} style={{ width: "100%", height: "auto", display: "block" }} role="img" aria-label="최근 14일 일별 스캔 횟수 막대그래프">
          <line x1="0" y1={H} x2={W} y2={H} stroke="var(--ol)" strokeWidth="1" />
          {days.map((d, i) => {
            const h = (d.total / maxTotal) * (H - 18);
            return (
              <g key={d.key}>
                <rect x={i * bw + 4} y={H - h} width={bw - 8} height={h} fill="var(--green)" />
                {d.total > 0 && (
                  <text x={i * bw + bw / 2} y={H - h - 4} textAnchor="middle" fontSize="10" fill="var(--ink)">
                    {d.total}
                  </text>
                )}
                <text x={i * bw + bw / 2} y={H + 13} textAnchor="middle" fontSize="10" fill="var(--sub)">
                  {d.label}
                </text>
              </g>
            );
          })}
        </svg>
        <p className="tiny" style={{ marginBottom: 0 }}>이번 주 {weekScans.length}건 · 아래 숫자는 날짜예요.</p>
      </section>

      <section className="card">
        <div className="card-h">분류별 비율과 95% 신뢰구간</div>
        {shares.length ? (
          <div className="table-scroll">
            <table className="data-tbl">
              <thead>
                <tr>
                  <th>분류</th>
                  <th>건수</th>
                  <th>비율</th>
                  <th>95% 구간</th>
                </tr>
              </thead>
              <tbody>
                {shares.map((s) => (
                  <tr key={s.cat}>
                    <td>{CATS[s.cat].short}</td>
                    <td>{s.count}</td>
                    <td>{Math.round(s.share * 100)}%</td>
                    <td>
                      {Math.round(s.lo * 100)}~{Math.round(s.hi * 100)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="sub-text" style={{ marginBottom: 0 }}>기록이 쌓이면 비율이 나타나요.</p>
        )}
        <p className="tiny" style={{ marginBottom: 0 }}>기록이 적을수록 구간이 넓어서 참고용으로만 봐 주세요.</p>
      </section>

      <section className="card">
        <div className="card-h">
          <span>AI 확신도 보정 (ECE)</span>
          <span className="pill info">{ece.ece == null ? "데이터 없음" : ece.ece.toFixed(3)}</span>
        </div>
        <p className="sub-text">AI가 말한 확신도와 실제 맞은 비율이 얼마나 가까운지 보여 줘요. 0에 가까울수록 잘 맞아요.</p>
        {ece.bins.length ? (
          <div className="table-scroll">
            <table className="data-tbl">
              <thead>
                <tr>
                  <th>확신도</th>
                  <th>건수</th>
                  <th>평균 확신</th>
                  <th>실제 정답률</th>
                </tr>
              </thead>
              <tbody>
                {ece.bins.map((b) => (
                  <tr key={b.range}>
                    <td>{b.range}</td>
                    <td>{b.n}</td>
                    <td>{Math.round(b.avgConf * 100)}%</td>
                    <td>{Math.round(b.acc * 100)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="tiny" style={{ marginBottom: 0 }}>'맞아요'·'달라요'로 확인한 기록이 있으면 계산해요.</p>
        )}
      </section>

      <BottomSheet open={reviewOpen} title="이번 주 우리 집 회고" onClose={() => setReviewOpen(false)}>
        <ul className="steps-list">
          <li>이번 주 활동한 날: {derived.weeklyActiveDays}일</li>
          <li>최근 7일 확인한 물건: {weekScans.length}건</li>
          <li>도움 없이 맞힌 비율: {pct(derived.um2IndependentAcc)}</li>
          <li>오답 전시관에 남은 물건: {derived.mistakeExhibition.length}개</li>
          <li>
            가장 많이 확인한 분류: {shares[0] ? `${CATS[shares[0].cat].name} (${shares[0].count}건)` : "아직 없어요"}
          </li>
        </ul>
        <p className="tiny">다음 주에는 헷갈렸던 물건 1개만 다시 복습해 봐요. 부담 갖지 않아도 괜찮아요.</p>
        <button type="button" className="btn pri" style={{ width: "100%" }} onClick={closeReview}>
          확인했어요
        </button>
      </BottomSheet>
    </div>
  );
};

/* ───────── 탭 루트 ───────── */
const LearnTab: React.FC = () => {
  const [seg, setSeg] = useState<Seg>("scans");
  return (
    <div style={{ minWidth: 0 }}>
      <div className="seg-bar" role="tablist" aria-label="기록·학습 구분">
        {SEGS.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={seg === s.id}
            className={`seg-btn ${seg === s.id ? "on" : ""}`}
            style={{ minHeight: 44, flex: "1 0 auto" }}
            onClick={() => setSeg(s.id)}
          >
            {s.label}
          </button>
        ))}
      </div>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={seg}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          transition={TOSS_FAST_EASE}
          style={{ minWidth: 0 }}
        >
          {seg === "scans" && <ScansSeg />}
          {seg === "quiz" && <QuizSeg />}
          {seg === "mistakes" && <MistakesSeg />}
          {seg === "stats" && <StatsSeg />}
        </motion.div>
      </AnimatePresence>
    </div>
  );
};

export const learnModule: FeatureModule = {
  id: "learn",
  name: "기록·학습",
  description: "스캔 기록 확인·정정, 복습 퀴즈와 미니게임, 오답 전시관, 통계·회고",
  navItem: { id: "learn", label: "기록·학습", icon: "log", order: 2 },
  Component: LearnTab,
};
