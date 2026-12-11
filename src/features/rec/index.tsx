import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { FeatureModule } from "@/core/featureRegistry";
import { useAppStore } from "@/core/featureRegistry";
import { useAppData } from "@/core/useAppData";
import { appendEvent } from "@/core/db";
import { recClient } from "@/core/recClient";
import type { CatalogProduct, RecItemResult } from "@/domain/recommender";
import { TOSS_FAST_EASE } from "@/shared/motion/toss";
import { AddToShoppingButton, ShoppingListCard } from "@/features/daily/components";
import { NutriCompareChart, RecEvalChart } from "@/shared/components/FintechCharts";
import {
  CURATED_CATEGORIES,
  CURATED_PRODUCTS,
  findCuratedAlternatives,
  toExactNutritionRows,
  type CuratedCategoryKey,
  type CuratedProduct,
} from "@/domain/curatedCatalog";
import { CATS } from "@/domain/kb";
import { NutrientStudio } from "./NutrientStudio";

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
const RankSeg: React.FC<{ ratings: Ratings; evalData: Record<string, unknown> | null }> = ({ ratings, evalData }) => {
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
    <div>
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
      <RecEvalChart evalData={evalData} />
    </div>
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

function curatedToChartProduct(p: CuratedProduct): CatalogProduct {
  return {
    id: p.id,
    name: p.name,
    brand: p.brand,
    category: p.twin.formBadge,
    is_new: false,
    flavor: {
      sweet: Math.min(1, p.nutrition.sugar_g / 25),
      salty: Math.min(1, p.nutrition.sodium_mg / 1200),
      spicy: 0,
      rich: Math.min(1, p.nutrition.fat_g / 15),
    },
    nutrition: { ...p.nutrition },
    health: {
      grade: p.nutriGrade,
      score: p.nutriScore,
      index: Math.max(0, Math.min(100, Math.round(80 - p.nutriScore * 3))),
    },
  };
}

/* ───────── 영양·대체품 (편의점 매출 TOP 56 · 7대 포장 카테고리 × 8종 결측 0%) ───────── */
const NutriSeg: React.FC<{ ratings: Ratings }> = ({ ratings }) => {
  const [activeCat, setActiveCat] = useState<CuratedCategoryKey | "top56">("top56");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<CuratedProduct>(
    () => CURATED_PRODUCTS.find((p) => p.cvsRank === 1) ?? CURATED_PRODUCTS[0]
  );

  const trimmed = query.trim().toLowerCase();
  const visibleProducts = trimmed
    ? CURATED_PRODUCTS.filter(
        (p) =>
          p.name.toLowerCase().includes(trimmed) ||
          p.brand.toLowerCase().includes(trimmed) ||
          p.twin.formBadge.toLowerCase().includes(trimmed) ||
          p.twin.packagingDetail.toLowerCase().includes(trimmed) ||
          `#${p.cvsRank}` === trimmed
      ).sort((a, b) => a.cvsRank - b.cvsRank)
    : activeCat === "top56"
    ? [...CURATED_PRODUCTS].sort((a, b) => a.cvsRank - b.cvsRank)
    : CURATED_PRODUCTS.filter((p) => p.category === activeCat).sort((a, b) => a.cvsRank - b.cvsRank);

  const activeCatMeta = activeCat === "top56" ? null : CURATED_CATEGORIES.find((c) => c.id === activeCat) ?? CURATED_CATEGORIES[0];
  const alternatives = findCuratedAlternatives(selected);
  const selectedChartObj = curatedToChartProduct(selected);
  const altChartObjs = alternatives.map(curatedToChartProduct);

  return (
    <div>
      <section className="card">
        <div className="card-h">
          <div>
            <span className="eyebrow-tag">CONVENIENCE TOP 56 · 7×8 BALANCED · 0% MISSING</span>
            <div style={{ marginTop: 2 }}>편의점 매출 TOP 56 실물 제품 고르기</div>
          </div>
          <span className="pill ok">7카테고리 × 8종</span>
        </div>
        <p className="sub-text" style={{ marginBottom: 10 }}>
          편의점 매출 상위 56종을 7개 포장 카테고리에 중복 없이 균형 배치했어요(각 8종, 결측 0%). 실물 3D 모형으로 영양과 배출을 함께 비교해요.
        </p>

        {/* Top 56 + 7 packaging/recycling categories */}
        <div className="chips" role="tablist" aria-label="포장·분리배출 카테고리 및 매출 TOP 56" style={{ marginBottom: 10 }}>
          <button
            type="button"
            role="tab"
            aria-selected={!trimmed && activeCat === "top56"}
            className={`chip${!trimmed && activeCat === "top56" ? " on" : ""}`}
            onClick={() => {
              setQuery("");
              setActiveCat("top56");
            }}
          >
            매출 TOP 56
          </button>
          {CURATED_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              role="tab"
              aria-selected={!trimmed && activeCat === cat.id}
              className={`chip${!trimmed && activeCat === cat.id ? " on" : ""}`}
              onClick={() => {
                setQuery("");
                setActiveCat(cat.id);
                const first = CURATED_PRODUCTS.filter((p) => p.category === cat.id).sort((a, b) => a.cvsRank - b.cvsRank)[0];
                if (first) setSelected(first);
              }}
            >
              {CATS[cat.recycleCategory].icon} {cat.shortLabel} (8)
            </button>
          ))}
        </div>

        <input
          className="input-box"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="제품·포장 검색 (예: 삼각김밥, 새우깡, 포카리, 빼빼로, 우유팩)"
          aria-label="포장·영양 제품 검색"
          style={{ marginBottom: 8 }}
        />

        {!trimmed && (
          <div className="tiny" style={{ marginTop: 0, marginBottom: 8 }}>
            {activeCatMeta ? (
              <>
                <b>{activeCatMeta.label}</b> · {activeCatMeta.formSummary}
              </>
            ) : (
              <>
                <b>편의점 매출 TOP 56 균형 분포</b> · 1~14 / 15~28 / 29~42 / 43~56 구간마다 7개 카테고리 각 2종씩 고르게 수록
              </>
            )}
          </div>
        )}

        {visibleProducts.length ? (
          <div className="curated-grid curated-grid-scroll" role="listbox" aria-label="선택 가능한 제품 목록">
            {visibleProducts.map((p) => {
              const isOn = selected.id === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  role="option"
                  aria-selected={isOn}
                  className={`curated-item-btn${isOn ? " on" : ""}`}
                  onClick={() => setSelected(p)}
                >
                  <div className="curated-item-top">
                    <span className="row nowrap" style={{ gap: 4 }}>
                      <span className="curated-rank-pill">#{p.cvsRank}</span>
                      <span
                        className="curated-form-tag"
                        style={{ background: p.twin.secondaryHex }}
                      >
                        {p.twin.formBadge}
                      </span>
                    </span>
                    <span className="curated-grade">Nutri {p.nutriGrade}</span>
                  </div>
                  <div className="curated-item-name">{p.name}</div>
                  <div className="curated-item-meta">
                    {p.brand} · {p.nutrition.kcal}kcal · 단백질 {p.nutrition.protein_g}g
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <p className="sub-text">검색 결과가 없어요. 다른 포장 형태나 제품명을 입력해 보세요.</p>
        )}
      </section>

      <section className="card">
        <div className="card-h">
          <div>
            <div>{selected.name}</div>
            <div className="tiny" style={{ margin: "2px 0 0" }}>
              {selected.brand} · {selected.servingLabel} · {selected.twin.formBadge}
            </div>
          </div>
          <AddToShoppingButton productId={selected.id} name={selected.name} />
        </div>

        <NutrientStudio
          productName={selected.name}
          rows={toExactNutritionRows(selected.nutrition)}
          curatedProduct={selected}
        />

        <div className="caution-box" style={{ marginTop: 12 }}>
          <b>Nutri-Score 참고값:</b> 등급 {selected.nutriGrade} (계산 점수 {selected.nutriScore}) · {selected.factNote}
          <br />
          영양성분 8개 항목을 공개된 계산식에 넣은 참고 정보예요. 제품의 가치를 단정하는 기준이 아니에요.
        </div>

        <div className="card-h" style={{ marginTop: 14 }}>포장·영양 대체품 3개</div>
        <NutriCompareChart selected={selectedChartObj} alternatives={altChartObjs} />

        <div className="alt-curated-list">
          {alternatives.map((altProd) => {
            const pDiff = Number((altProd.nutrition.protein_g - selected.nutrition.protein_g).toFixed(1));
            const sDiff = Number((altProd.nutrition.sugar_g - selected.nutrition.sugar_g).toFixed(1));
            const naDiff = altProd.nutrition.sodium_mg - selected.nutrition.sodium_mg;
            const recMeta = CATS[altProd.recycleCategory];
            return (
              <div key={altProd.id} className="alt-curated-row">
                <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                  <div className="sp">
                    <div className="row" style={{ gap: 6, alignItems: "center", marginBottom: 3 }}>
                      <span
                        className="curated-form-tag"
                        style={{ background: altProd.twin.secondaryHex }}
                      >
                        {altProd.twin.formBadge}
                      </span>
                      <span className="tiny" style={{ margin: 0 }}>
                        {recMeta.icon} {recMeta.short} · Nutri {altProd.nutriGrade}
                      </span>
                    </div>
                    <b style={{ fontSize: 14 }}>{altProd.name}</b>
                    <div className="tiny" style={{ marginTop: 3 }}>
                      단백질 {altProd.nutrition.protein_g}g ({pDiff >= 0 ? `+${pDiff}` : pDiff}g) · 당류 {altProd.nutrition.sugar_g}g ({sDiff >= 0 ? `+${sDiff}` : sDiff}g) · 나트륨 {altProd.nutrition.sodium_mg}mg ({naDiff >= 0 ? `+${naDiff}` : naDiff}mg)
                    </div>
                  </div>
                  <div className="row nowrap" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="btn sm"
                      onClick={() => {
                        setActiveCat(altProd.category);
                        setSelected(altProd);
                      }}
                    >
                      3D 보기
                    </button>
                    <AddToShoppingButton productId={altProd.id} name={altProd.name} />
                  </div>
                </div>
                <div style={{ marginTop: 6 }}>
                  <RateButtons product={curatedToChartProduct(altProd)} ratings={ratings} />
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};

/* ───────── 탭 루트 ───────── */
const RecTab: React.FC = () => {
  const { derived } = useAppData();
  const seg = useAppStore((s) => s.recSeg);
  const setSeg = useAppStore((s) => s.setRecSeg);
  const [state, setState] = useState<{
    status: "loading" | "ready" | "error";
    synthetic: boolean;
    evalData: Record<string, unknown> | null;
    message: string;
  }>({
    status: "loading",
    synthetic: false,
    evalData: null,
    message: "",
  });

  useEffect(() => {
    let alive = true;
    recClient
      .load()
      .then((r) => alive && setState({ status: "ready", synthetic: r.synthetic, evalData: r.evalData, message: "" }))
      .catch((e) => alive && setState({ status: "error", synthetic: false, evalData: null, message: errMsg(e) }));
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div style={{ minWidth: 0 }}>
      <div className="seg-bar" role="tablist" aria-label="영양 정보 구분">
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

      <ShoppingListCard />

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
              {seg === "rank" && <RankSeg ratings={derived.ratings} evalData={state.evalData} />}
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
  name: "영양 정보",
  description: "7대 포장 형태별 3D 실물 모형, 결측 0% 영양 기준치 시각화, 맞춤 추천과 대체품",
  navItem: { id: "rec", label: "영양 정보", icon: "rec", order: 3 },
  Component: RecTab,
};
