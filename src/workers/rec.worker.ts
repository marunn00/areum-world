import { RecommenderEngine, type CatalogProduct, type RecModel } from "@/domain/recommender";

const engine = new RecommenderEngine();
let ready = false;
let loadError: string | null = null;
let evalData: Record<string, unknown> | null = null;

type Req =
  | { id: number; type: "LOAD"; baseUrl: string }
  | { id: number; type: "SEARCH"; query: string; limit?: number }
  | { id: number; type: "GET_BY_IDS"; ids: string[] }
  | { id: number; type: "COLD_START"; k?: number }
  | { id: number; type: "RANK"; ratings: Record<string, 1 | -1>; k?: number }
  | { id: number; type: "RADAR"; ratings: Record<string, 1 | -1>; threshold?: number; k?: number }
  | { id: number; type: "ALTERNATIVES"; productId: string; ratings: Record<string, 1 | -1>; k?: number }
  | { id: number; type: "SAMPLE_FOR_DEMO" };

self.onmessage = async (e: MessageEvent<Req>) => {
  const msg = e.data;
  try {
    if (msg.type === "LOAD") {
      loadError = null;
      if (!ready) {
        const [catRes, modRes] = await Promise.all([
          fetch(`${msg.baseUrl}catalog.json`),
          fetch(`${msg.baseUrl}model.json`),
        ]);
        if (!catRes.ok || !modRes.ok) throw new Error("추천 데이터 파일을 읽지 못했습니다.");
        const catalog: CatalogProduct[] = await catRes.json();
        const model: RecModel = await modRes.json();
        engine.init(catalog, model);
        try {
          const evRes = await fetch(`${msg.baseUrl}eval.json`);
          if (evRes.ok) evalData = await evRes.json();
        } catch {
          evalData = null;
        }
        ready = true;
      }
      self.postMessage({
        id: msg.id,
        ok: true,
        data: { count: engine.catalog.length, synthetic: !!engine.model?.synthetic_training, evalData },
      });
      return;
    }

    if (!ready) throw new Error(loadError || "추천 엔진이 아직 준비 중입니다.");

    if (msg.type === "SEARCH") {
      self.postMessage({ id: msg.id, ok: true, data: engine.search(msg.query, msg.limit ?? 15) });
    } else if (msg.type === "GET_BY_IDS") {
      const map: Record<string, CatalogProduct> = {};
      for (const pid of msg.ids) {
        const p = engine.getById(pid);
        if (p) map[pid] = p;
      }
      self.postMessage({ id: msg.id, ok: true, data: map });
    } else if (msg.type === "COLD_START") {
      self.postMessage({ id: msg.id, ok: true, data: engine.coldStartPicks(msg.k ?? 8) });
    } else if (msg.type === "RANK") {
      const r = engine.rank(msg.ratings, { k: msg.k ?? 10 });
      const products: Record<string, CatalogProduct> = {};
      r.items.forEach((x) => {
        const p = engine.getById(x.id);
        if (p) products[x.id] = p;
      });
      self.postMessage({ id: msg.id, ok: true, data: { ...r, products } });
    } else if (msg.type === "RADAR") {
      const r = engine.radar(msg.ratings, { threshold: msg.threshold ?? 0.8, k: msg.k });
      const products: Record<string, CatalogProduct> = {};
      r.items.forEach((x) => {
        const p = engine.getById(x.id);
        if (p) products[x.id] = p;
      });
      self.postMessage({ id: msg.id, ok: true, data: { ...r, products } });
    } else if (msg.type === "ALTERNATIVES") {
      const items = engine.alternatives(msg.productId, msg.ratings, msg.k ?? 3);
      const products: Record<string, CatalogProduct> = {};
      items.forEach((x) => {
        const p = engine.getById(x.id);
        if (p) products[x.id] = p;
      });
      self.postMessage({ id: msg.id, ok: true, data: { items, products } });
    } else if (msg.type === "SAMPLE_FOR_DEMO") {
      const sample = engine.catalog
        .filter((_, idx) => idx % 4 === 0)
        .map((p) => ({ id: p.id, category: p.category, is_new: p.is_new, flavor: p.flavor }));
      self.postMessage({ id: msg.id, ok: true, data: sample });
    }
  } catch (err) {
    loadError = err instanceof Error ? err.message : String(err);
    self.postMessage({ id: msg.id, ok: false, error: loadError });
  }
};
