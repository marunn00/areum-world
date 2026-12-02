export interface CatalogProduct {
  id: string;
  name: string;
  brand: string;
  category: string;
  is_new?: boolean;
  popularity?: number;
  flavor: { sweet: number; salty: number; spicy: number; rich: number };
  nutrition: Record<string, number | null>;
  health: { score: number; grade: string; index: number; points?: Record<string, unknown> };
}

export interface RecModel {
  synthetic_training?: boolean;
  item_ids: string[];
  item_X: number[][];
  item_emb: number[][];
  item_category: number[];
  categories?: string[];
  occasion_groups?: Record<string, string[]>;
  stage1_k: number;
  mmr_lambda?: number;
  flav_mean: number[];
  cat_prior?: number;
  user_tower: { hmax: number; W1: number[][]; b1: number[]; W2: number[][]; b2: number[] };
  ranker: {
    intercept: number;
    coef: number[];
    mean: number[];
    std: number[];
    cat_prior?: number;
  };
  calibration: {
    chosen: "raw" | "platt" | "isotonic";
    platt: { a: number; b: number };
    isotonic: { x: number[]; y: number[] };
  };
}

export interface RecItemResult {
  id: string;
  match: number;
  explore?: boolean;
  healthDelta?: number;
  reasons: string[];
  trace: { stage1_score: number; stage2_prob: number; calibrated: number; mmr_rank?: number };
}

const FLAV = ["sweet", "salty", "spicy", "rich"] as const;
const FLAV_KO: Record<(typeof FLAV)[number], string> = {
  sweet: "단맛",
  salty: "짭짤함",
  spicy: "매운맛",
  rich: "고소함",
};

function sigmoid(z: number): number {
  return 1 / (1 + Math.exp(-z));
}
function dotv(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}
function mulberry32(a: number): () => number {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function randn(r: () => number): number {
  const u = 1 - r();
  const v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
function gamma(shape: number, r: () => number): number {
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    const x = randn(r);
    let v = 1 + c * x;
    if (v <= 0) continue;
    v = v * v * v;
    const u = r();
    if (Math.log(u) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v;
  }
}
function beta(a: number, b: number, r: () => number): number {
  const x = gamma(a, r);
  const y = gamma(b, r);
  return x / (x + y);
}

export class RecommenderEngine {
  catalog: CatalogProduct[] = [];
  model: RecModel | null = null;
  private idToIdx: Record<string, number> = {};
  private embNorm: number[][] = [];

  init(catalog: CatalogProduct[], model: RecModel) {
    this.catalog = catalog;
    this.model = model;
    this.idToIdx = {};
    catalog.forEach((it, i) => {
      this.idToIdx[it.id] = i;
    });
    this.embNorm = model.item_emb.map((e) => {
      const n = Math.sqrt(dotv(e, e)) || 1;
      return e.map((x) => x / n);
    });
  }

  getById(id: string): CatalogProduct | undefined {
    const idx = this.idToIdx[id];
    return idx !== undefined ? this.catalog[idx] : undefined;
  }

  search(query: string, limit = 20): CatalogProduct[] {
    const toks = String(query || "")
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    if (!toks.length) return [];
    const out: Array<[number, number, CatalogProduct]> = [];
    for (const it of this.catalog) {
      const name = it.name.toLowerCase();
      const hay = `${name} ${it.brand.toLowerCase()}`;
      let sc = 0;
      let ok = true;
      for (const tok of toks) {
        const p = hay.indexOf(tok);
        if (p < 0) {
          ok = false;
          break;
        }
        sc += p === 0 ? 0 : name.includes(tok) ? 1 : 2;
      }
      if (ok) out.push([sc, name.length, it]);
    }
    out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    return out.slice(0, limit).map((x) => x[2]);
  }

  coldStartPicks(k = 8): CatalogProduct[] {
    const byCat: Record<string, CatalogProduct[]> = {};
    for (const p of this.catalog) {
      if (p.is_new) continue;
      (byCat[p.category] ||= []).push(p);
    }
    const cats = Object.keys(byCat);
    const out: CatalogProduct[] = [];
    let round = 0;
    while (out.length < k && round < 10) {
      for (const c of cats) {
        const arr = byCat[c];
        if (arr[round] && out.length < k) out.push(arr[round]);
      }
      round++;
    }
    return out;
  }

  private userState(ratings: Record<string, 1 | -1>) {
    const M = this.model!;
    const keys = Object.keys(ratings || {}).filter((k) => k in this.idToIdx && (ratings[k] === 1 || ratings[k] === -1));
    const n = keys.length;
    const hmax = M.user_tower.hmax;
    const used = keys.slice(-hmax);
    const F = M.item_X[0].length;
    const fl = new Array<number>(F).fill(0);
    const fd = new Array<number>(F).fill(0);
    let nl = 0;
    let nd = 0;
    for (const k of used) {
      const x = M.item_X[this.idToIdx[k]];
      if (ratings[k] === 1) {
        nl++;
        for (let j = 0; j < F; j++) fl[j] += x[j];
      } else {
        nd++;
        for (let j = 0; j < F; j++) fd[j] += x[j];
      }
    }
    for (let j = 0; j < F; j++) {
      fl[j] /= Math.max(nl, 1);
      fd[j] /= Math.max(nd, 1);
    }
    const inp = [...fl, ...fd, nl / hmax, nd / hmax];
    const T = M.user_tower;
    const h = T.b1.map((b, o) => {
      let s = b;
      for (let i = 0; i < inp.length; i++) s += inp[i] * T.W1[i][o];
      return s > 0 ? s : 0;
    });
    const uv = T.b2.map((b, o) => {
      let s = b;
      for (let i = 0; i < h.length; i++) s += h[i] * T.W2[i][o];
      return s;
    });
    const prof = nl ? fl.slice(0, 4) : M.flav_mean;
    const catN: Record<number, number> = {};
    const catL: Record<number, number> = {};
    const brand: Record<string, number[]> = {};
    for (const k of used) {
      const idx = this.idToIdx[k];
      const it = this.catalog[idx];
      const c = M.item_category[idx];
      catN[c] = (catN[c] || 0) + 1;
      if (ratings[k] === 1) catL[c] = (catL[c] || 0) + 1;
      (brand[it.brand] ||= []).push(ratings[k]);
    }
    const liked = used.filter((k) => ratings[k] === 1);
    const hLike = liked.length
      ? liked.reduce((a, k) => a + this.catalog[this.idToIdx[k]].health.index, 0) / liked.length
      : 50;
    return { keys, n, nl, hLike, uv, prof, catN, catL, brand, rated: new Set(keys) };
  }

  private calibrate(z: number): number {
    const c = this.model!.calibration;
    if (c.chosen === "raw") return sigmoid(z);
    if (c.chosen === "platt") return sigmoid(c.platt.a * z + c.platt.b);
    const x = c.isotonic.x;
    const y = c.isotonic.y;
    if (z <= x[0]) return y[0];
    if (z >= x[x.length - 1]) return y[y.length - 1];
    let lo = 0;
    let hi = x.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (x[m] <= z) lo = m;
      else hi = m;
    }
    return y[lo] + ((y[hi] - y[lo]) * (z - x[lo])) / (x[hi] - x[lo] || 1);
  }

  private scoreItem(st: ReturnType<RecommenderEngine["userState"]>, i: number, s1?: number) {
    const M = this.model!;
    const it = this.catalog[i];
    const cidx = M.item_category[i];
    const pr = M.cat_prior ?? M.ranker.cat_prior ?? 0.38;
    const stage1Score = s1 === undefined ? dotv(M.item_emb[i], st.uv) : s1;
    const f = [stage1Score];
    for (let k = 0; k < 4; k++) f.push(-Math.abs(st.prof[k] - it.flavor[FLAV[k]]));
    f.push(((st.catL[cidx] || 0) + 2 * pr) / ((st.catN[cidx] || 0) + 2));
    const b = st.brand[it.brand];
    f.push(b ? b.reduce((a, v) => a + v, 0) / (b.length + 1) : 0);
    f.push(it.health.index / 100);
    const R = M.ranker;
    let z = R.intercept;
    for (let j = 0; j < f.length; j++) {
      z += ((f[j] - R.mean[j]) / (R.std[j] || 1)) * R.coef[j];
    }
    const prob = sigmoid(z);
    const cal = this.calibrate(z);
    return { i, it, stage1Score, prob, cal };
  }

  private buildReasons(st: ReturnType<RecommenderEngine["userState"]>, it: CatalogProduct, cal: number): string[] {
    if (st.nl === 0) return ["아직 좋아요가 없어 인기·성분 기준이에요"];
    const out: string[] = [];
    const close = FLAV.filter((k, idx) => Math.abs(st.prof[idx] - it.flavor[k]) <= 0.2).map((k) => FLAV_KO[k]);
    if (close.length) out.push(`${close.slice(0, 2).join("·")} 성향이 좋아한 제품과 비슷해요`);
    if (it.flavor.salty + 0.12 < st.prof[1]) out.push("평소 고른 제품보다 나트륨이 낮아요");
    else if (it.flavor.sweet + 0.12 < st.prof[0]) out.push("평소 고른 제품보다 당류가 낮아요");
    if (st.brand[it.brand]?.some((v) => v === 1)) out.push(`좋아하신 ${it.brand} 제품과 같은 브랜드예요`);
    if (!out.length) out.push(`합성 모델 기준 매칭률 ${Math.round(cal * 100)}%로 계산됐어요`);
    return out.slice(0, 2);
  }

  rank(ratings: Record<string, 1 | -1>, opts: { k?: number; pool?: "all" | "new" } = {}): { items: RecItemResult[]; lowData: boolean } {
    if (!this.model) return { items: [], lowData: true };
    const k = opts.k ?? 10;
    const st = this.userState(ratings);
    const idxs: number[] = [];
    for (let i = 0; i < this.catalog.length; i++) {
      const it = this.catalog[i];
      if (st.rated.has(it.id)) continue;
      if (opts.pool === "new" && !it.is_new) continue;
      idxs.push(i);
    }
    const top1 = idxs
      .map((i) => [i, dotv(this.model!.item_emb[i], st.uv)] as const)
      .sort((a, b) => b[1] - a[1])
      .slice(0, this.model.stage1_k);

    const scored = top1.map(([i, s1]) => this.scoreItem(st, i, s1)).sort((a, b) => b.cal - a.cal);

    // MMR 다양성 선택
    const lam = this.model.mmr_lambda ?? 0.5;
    const chosen: typeof scored = [];
    const pool = scored.slice(0, 60);
    const mainK = k >= 5 ? k - 1 : k;
    while (chosen.length < mainK && pool.length) {
      let bestIdx = 0;
      let bestVal = -Infinity;
      for (let j = 0; j < pool.length; j++) {
        const cand = pool[j];
        let maxSim = 0;
        for (const ch of chosen) {
          const sim = dotv(this.embNorm[cand.i], this.embNorm[ch.i]);
          if (sim > maxSim) maxSim = sim;
        }
        const v = lam * cand.cal - (1 - lam) * maxSim;
        if (v > bestVal) {
          bestVal = v;
          bestIdx = j;
        }
      }
      chosen.push(pool.splice(bestIdx, 1)[0]);
    }

    const res: RecItemResult[] = chosen.map((c, idx) => ({
      id: c.it.id,
      match: c.cal,
      reasons: this.buildReasons(st, c.it, c.cal),
      trace: { stage1_score: c.stage1Score, stage2_prob: c.prob, calibrated: c.cal, mmr_rank: idx + 1 },
    }));

    // 톰슨 탐색 슬롯 1개
    if (k >= 5 && pool.length) {
      const seed = hashStr(st.keys.sort().map((x) => `${x}:${ratings[x]}`).join("|"));
      const rnd = mulberry32(seed);
      const cats = [...new Set(pool.map((c) => this.model!.item_category[c.i]))];
      let bestCat = cats[0];
      let bestDraw = -1;
      for (const c of cats) {
        const draw = beta(1 + (st.catL[c] || 0), 1 + ((st.catN[c] || 0) - (st.catL[c] || 0)), rnd);
        if (draw > bestDraw) {
          bestDraw = draw;
          bestCat = c;
        }
      }
      const exp = pool.find((p) => this.model!.item_category[p.i] === bestCat) || pool[0];
      if (exp) {
        res.push({
          id: exp.it.id,
          match: exp.cal,
          explore: true,
          reasons: this.buildReasons(st, exp.it, exp.cal),
          trace: { stage1_score: exp.stage1Score, stage2_prob: exp.prob, calibrated: exp.cal, mmr_rank: res.length + 1 },
        });
      }
    }

    return { items: res, lowData: st.n < 5 || st.nl === 0 };
  }

  radar(ratings: Record<string, 1 | -1>, opts: { threshold?: number; k?: number } = {}): { items: RecItemResult[]; fewRatings: boolean } {
    if (!this.model) return { items: [], fewRatings: true };
    const st = this.userState(ratings);
    if (st.n < 5 || st.nl === 0) return { items: [], fewRatings: true };
    const threshold = opts.threshold ?? 0.8;
    const newIdxs: number[] = [];
    for (let i = 0; i < this.catalog.length; i++) {
      if (this.catalog[i].is_new && !st.rated.has(this.catalog[i].id)) newIdxs.push(i);
    }
    const scored = newIdxs
      .map((i) => this.scoreItem(st, i))
      .filter((x) => x.cal >= threshold)
      .sort((a, b) => b.cal - a.cal);
    const sliced = opts.k ? scored.slice(0, opts.k) : scored;
    return {
      fewRatings: false,
      items: sliced.map((c, idx) => ({
        id: c.it.id,
        match: c.cal,
        reasons: this.buildReasons(st, c.it, c.cal),
        trace: { stage1_score: c.stage1Score, stage2_prob: c.prob, calibrated: c.cal, mmr_rank: idx + 1 },
      })),
    };
  }

  alternatives(productId: string, ratings: Record<string, 1 | -1>, k = 3): RecItemResult[] {
    if (!this.model || !(productId in this.idToIdx)) return [];
    const baseIdx = this.idToIdx[productId];
    const base = this.catalog[baseIdx];
    const st = this.userState(ratings);
    const baseScore = this.scoreItem(st, baseIdx);
    const groups = this.model.occasion_groups || {
      snack: ["과자", "초콜릿·사탕", "빵", "아이스크림"],
      drink: ["음료"],
      meal: ["라면·간편식"],
    };
    const sameGroup = Object.values(groups).find((g) => g.includes(base.category)) || [base.category];
    const candIdxs: number[] = [];
    for (let i = 0; i < this.catalog.length; i++) {
      const it = this.catalog[i];
      if (i === baseIdx || st.rated.has(it.id)) continue;
      if (!sameGroup.includes(it.category)) continue;
      if (it.health.index < base.health.index) continue;
      candIdxs.push(i);
    }
    const top1 = candIdxs
      .map((i) => [i, dotv(this.model!.item_emb[i], st.uv)] as const)
      .sort((a, b) => b[1] - a[1])
      .slice(0, this.model.stage1_k);

    return top1
      .map(([i, s1]) => this.scoreItem(st, i, s1))
      .filter((x) => x.cal >= baseScore.cal)
      .sort((a, b) => b.cal - a.cal || b.it.health.index - a.it.health.index)
      .slice(0, k)
      .map((c, idx) => ({
        id: c.it.id,
        match: c.cal,
        healthDelta: Math.round(c.it.health.index - base.health.index),
        reasons: this.buildReasons(st, c.it, c.cal),
        trace: { stage1_score: c.stage1Score, stage2_prob: c.prob, calibrated: c.cal, mmr_rank: idx + 1 },
      }));
  }
}
