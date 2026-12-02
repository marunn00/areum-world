import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { FeatureModule } from "@/core/featureRegistry";
import { useAppStore } from "@/core/featureRegistry";
import { useAppData } from "@/core/useAppData";
import { appendEvent } from "@/core/db";
import { recClient } from "@/core/recClient";
import type { CatalogProduct, RecItemResult } from "@/domain/recommender";
import { formatSafeNutrition } from "@/domain/feedbackLoop";
import { TOSS_FAST_EASE } from "@/shared/motion/toss";

type Seg = "rank" | "rate" | "nutri";
const SEGS: Array<{ id: Seg; label: string }> = [
  { id: "rank", label: "맞춤 추천" },
  { id: "rate", label: "취향 평가" },
  { id: "nutri", label: "영양·대체" },
];

type Ratings = Record<string, 1 | -1>;
const matchPct = (m: number) => `${Math.round(m * 100)}%`;
const errMsg = (e: unknown) => (e instanceof Error ? e.message : "추천 엔진을 불러오지 못했어요.");

/* ───────── 공통 ───────── */
const RateButtons: React.FC<{ product: CatalogProduct; ratings: Ratings }> = ({ product, ratings }) => {
  const showToast = useAppStore((s) => s.showToast);
  const cur = ratings[product.id];
  async function rate(rating: 1 | -1) {
    await appendEvent("PRODUCT_RATED", { productId: product.id, rating });
    showToast(rating === 1 ? "취향에 반영했어요. 👍" : "다음 추천에서 참고할게요. 👎");
  }
  return (
    <div className="row nowrap" style={{ flexShrink: 0 }}>
      <button
        type="button"
        className={`btn ${cur === 1 ? "pri" : ""}`}
        style={{ minWidth: 44 }}
        aria-pressed={cur === 1}
        aria-label={`${product.name} 좋아요`}
        onClick={() => rate(1)}
      >
        👍
      </button>
      <button
        type="button"
        className={`btn ${cur === -1 ? "bad" : ""}`}
        style={{ minWidth: 44 }}
        aria-pressed={cur === -1}
        aria-label={`${product.name} 별로예요`}
        onClick={() => rate(-1)}
      >
        👎
      </button>
    </div>
  );
};

const ProductRow: React.FC<{
  product: CatalogProduct;
  ratings: Ratings;
  result?: RecItemResult;
  action?: React.ReactNode;
}> = ({ product, ratings, result, action }) => (
  <div style={{ padding: "10px 0", borderBottom: "1px solid var(--line)" }}>
    <div className="row nowrap">
      <div className="sp">
        <b style={{ overflowWrap: "anywhere" }}>{product.name}</b>
        <p className="tiny" style={{ margin: 0 }}>
          {product.brand} · {product.category}
          {product.is_new && " · 신상"}
        </p>
      </div>
      {result && <span className="pill ok" style={{ flexShrink: 0 }}>매칭 {matchPct(result.match)}</span>}
    </div>
    {result && (
      <ul className="steps-list" style={{ margin: "6px 0", fontSize: 13 }}>
        {result.reasons.map((r) => (
          <li key={r}>{r}</li>
        ))}
        {result.explore && <li>새로운 취향을 찾아보는 탐색 추천이에요</li>}
      </ul>
    )}
    <div className="row" style={{ justifyContent: "space-between", marginTop: 6 }}>
      <RateButtons product={product} ratings={ratings} />
      {action}
    </div>
  </div>
);

const ProductSearch: React.FC<{ onResults: (items: CatalogProduct[] | null) => void; placeholder: string }> = ({
  onResults,
  placeholder,
}) => {
  const [q, setQ] = useState("");
  const seq = useRef(0);
  useEffect(() => {
    const id = ++seq.current;
    if (!q.trim()) {
      onResults(null);
      return;
    }
    const t = window.setTimeout(() => {
      recClient
        .search(q.trim(), 10)
        .then((r) => id === seq.current && onResults(r))
        .catch(() => id === seq.current && onResults([]));
    }, 250);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  return (
    <input
      className="input-box"
      type="search"
      value={q}
      placeholder={placeholder}
      aria-label="제품 검색"
      onChange={(e) => setQ(e.target.value)}
      style={{ marginBottom: 10 }}
    />
  );
};


/* ───────── 맞춤 추천 ───────── */
const RankSeg: React.FC<{ ratings: Ratings }> = ({ ratings }) => {
  const [data, setData] = useState<Awaited<ReturnType<typeof recClient.rank>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ratingKey = JSON.stringify(ratings);

  useEffect(() => {
    let alive = true;
    recClient
      .rank(ratings, 10)
      .then((r) => alive && setData(r))
      .catch((e) => alive && setError(errMsg(e)));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ratingKey]);

  if (error) return <section className="card"><div className="caution-box" role="alert">{error}</div></section>;
  if (!data) return <section className="card" role="status">맞춤 추천을 계산하는 중이에요...</section>;

  return (
    <section className="card">
      <div className="card-h">나를 위한 추천 10개</div>
      {data.lowData && (
        <div className="caution-box">평가가 적어서 인기·성분 기준이 섞여 있어요. 취향 평가 탭에서 더 남겨 주세요.</div>
      )}
      {data.items.map((r) => {
        const p = data.products[r.id];
        return p ? <ProductRow key={r.id} product={p} ratings={ratings} result={r} /> : null;
      })}
    </section>
  );
};

/* ───────── 취향 평가 ───────── */
const RateSeg: React.FC<{ ratings: Ratings }> = ({ ratings }) => {
  const [picks, setPicks] = useState<CatalogProduct[] | null>(null);
  const [results, setResults] = useState<CatalogProduct[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const count = Object.keys(ratings).length;

  useEffect(() => {
    if (count >= 3) return;
    let alive = true;
    recClient
      .coldStartPicks(8)
      .then((r) => alive && setPicks(r))
      .catch((e) => alive && setError(errMsg(e)));
    return () => {
      alive = false;
    };
  }, [count >= 3]);

  const list = results ?? (count < 3 ? picks : null);

  return (
    <section className="card">
      <div className="card-h">
        <span>취향 평가</span>
        <span className="pill info">평가 {count}개</span>
      </div>
      <p className="sub-text">
        {count < 3
          ? "처음이라면 아래 8개를 먼저 평가해 보세요. 3개 이상이면 맞춤 추천이 시작돼요."
          : "제품을 검색해서 👍/👎로 취향을 알려 주세요."}
      </p>
      <ProductSearch onResults={setResults} placeholder="제품·브랜드 이름으로 검색" />
      {error && <div className="caution-box" role="alert">{error}</div>}
      {list ? (
        list.length ? (
          list.map((p) => <ProductRow key={p.id} product={p} ratings={ratings} />)
        ) : (
          <p className="sub-text">검색 결과가 없어요. 다른 이름으로 찾아보세요.</p>
        )
      ) : (
        !error && count < 3 && <p role="status">추천 제품을 불러오는 중이에요...</p>
      )}
    </section>
  );
};

/* ───────── 영양·대체품 ───────── */
const NutriSeg: React.FC<{ ratings: Ratings }> = ({ ratings }) => {
  const [picks, setPicks] = useState<CatalogProduct[] | null>(null);
  const [results, setResults] = useState<CatalogProduct[] | null>(null);
  const [selected, setSelected] = useState<CatalogProduct | null>(null);
  const [alt, setAlt] = useState<Awaited<ReturnType<typeof recClient.alternatives>> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    recClient
      .coldStartPicks(8)
      .then((r) => alive && setPicks(r))
      .catch((e) => alive && setError(errMsg(e)));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    setAlt(null);
    if (!selected) return;
    let alive = true;
    recClient
      .alternatives(selected.id, ratings, 3)
      .then((r) => alive && setAlt(r))
      .catch((e) => alive && setError(errMsg(e)));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  const list = results ?? picks;

  return (
    <div>
      <section className="card">
        <div className="card-h">제품 고르기</div>
        <ProductSearch onResults={setResults} placeholder="영양을 볼 제품 검색" />
        {error && <div className="caution-box" role="alert">{error}</div>}
        {list ? (
          list.length ? (
            <div className="chips">
              {list.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`chip ${selected?.id === p.id ? "on" : ""}`}
                  style={{ minHeight: 44, textAlign: "left", maxWidth: "100%" }}
                  onClick={() => setSelected(p)}
                >
                  {p.name}
                </button>
              ))}
            </div>
          ) : (
            <p className="sub-text">검색 결과가 없어요.</p>
          )
        ) : (
          !error && <p role="status">제품 목록을 불러오는 중이에요...</p>
        )}
      </section>

      {selected && (
        <section className="card">
          <div className="card-h">{selected.name}</div>
          <p className="tiny" style={{ marginTop: 0 }}>{selected.brand} · 1일 영양성분 기준치(한국인 기준) 대비 %</p>
          <div className="nut-grid">
            {formatSafeNutrition(selected.nutrition).map((r) => (
              <div key={r.key} className="nut-cell">
                {r.label}
                <b>{r.value == null ? "-" : `${r.value}${r.unit}`}</b>
                <small>{r.dvPct == null ? "정보 없음" : `${r.dvPct}%`}</small>
              </div>
            ))}
          </div>
          <div className="caution-box">
            <b>Nutri-Score 계산식 참고값:</b> 등급 {selected.health.grade} (계산 점수 {selected.health.score})
            <br />
            영양성분 수치를 공개된 계산식에 넣은 참고 정보예요. 제품의 가치를 판단하는 기준이 아니에요.
          </div>

          <div className="card-h" style={{ marginTop: 14 }}>비슷한 대체품 3개</div>
          {alt ? (
            alt.items.length ? (
              alt.items.map((r) => {
                const p = alt.products[r.id];
                if (!p) return null;
                const na = (v: number | null | undefined) => (typeof v === "number" ? v : null);
                const diff = (k: string, unit: string, label: string) => {
                  const a = na(p.nutrition[k]);
                  const b = na(selected.nutrition[k]);
                  return a == null || b == null ? null : `${label} ${a}${unit} (선택 제품 ${b}${unit})`;
                };
                const facts = [diff("sodium_mg", "mg", "나트륨"), diff("sugar_g", "g", "당류")].filter(Boolean);
                return (
                  <div key={r.id}>
                    <ProductRow product={p} ratings={ratings} result={r} />
                    {facts.length > 0 && <p className="tiny">{facts.join(" · ")}</p>}
                  </div>
                );
              })
            ) : (
              <p className="sub-text" style={{ marginBottom: 0 }}>비슷한 대체품을 찾지 못했어요.</p>
            )
          ) : (
            !error && <p role="status">대체품을 찾는 중이에요...</p>
          )}
        </section>
      )}
    </div>
  );
};

/* ───────── 탭 루트 ───────── */
const RecTab: React.FC = () => {
  const { derived } = useAppData();
  const [seg, setSeg] = useState<Seg>("rank");
  const [state, setState] = useState<{ status: "loading" | "ready" | "error"; synthetic: boolean; message: string }>({
    status: "loading",
    synthetic: false,
    message: "",
  });

  useEffect(() => {
    let alive = true;
    recClient
      .load()
      .then((r) => alive && setState({ status: "ready", synthetic: r.synthetic, message: "" }))
      .catch((e) => alive && setState({ status: "error", synthetic: false, message: errMsg(e) }));
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div style={{ minWidth: 0 }}>
      <div className="seg-bar" role="tablist" aria-label="신상·영양 구분">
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

      {state.status === "loading" && (
        <section className="card" role="status" aria-live="polite">
          <div className="card-h">추천 엔진을 준비하고 있어요</div>
          <p className="sub-text" style={{ marginBottom: 0 }}>제품 정보를 불러오는 중이에요. 잠시만 기다려 주세요.</p>
        </section>
      )}
      {state.status === "error" && (
        <section className="card">
          <div className="caution-box" role="alert">추천 엔진을 불러오지 못했어요. {state.message}</div>
        </section>
      )}
      {state.status === "ready" && (
        <>
          {state.synthetic && (
            <div className="caution-box" role="note">
              <b>합성 데이터 모델 안내:</b> 지금 추천은 실제 구매·소비 자료가 아니라 만들어 낸 연습용 데이터로 학습했어요. 참고용으로만 봐 주세요.
            </div>
          )}
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={seg}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={TOSS_FAST_EASE}
            >
              {seg === "rank" && <RankSeg ratings={derived.ratings} />}
              {seg === "rate" && <RateSeg ratings={derived.ratings} />}
              {seg === "nutri" && <NutriSeg ratings={derived.ratings} />}
            </motion.div>
          </AnimatePresence>
        </>
      )}
    </div>
  );
};

export const recModule: FeatureModule = {
  id: "rec",
  name: "신상·영양",
  description: "취향 80% 이상 신상 레이더, 맞춤 추천, 취향 평가, 영양 기준치와 대체품",
  navItem: { id: "rec", label: "신상·영양", icon: "rec", order: 3 },
  Component: RecTab,
};
