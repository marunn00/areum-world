import type { CatalogProduct, RecItemResult } from "@/domain/recommender";

export const WORKER_CALL_TIMEOUT_MS = 15000; // 오프라인/SW 지연 시 무한 대기 방지(Liveness)

interface PendingCall {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

class RecWorkerClient {
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, PendingCall>();
  private initPromise: Promise<{ count: number; synthetic: boolean; evalData: Record<string, unknown> | null }> | null = null;

  private resetWorker(reason?: string) {
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // ignore terminate error
      }
      this.worker = null;
    }
    this.initPromise = null;
    this.pending.forEach((p) => {
      clearTimeout(p.timer);
      p.reject(new Error(reason || "추천 워커가 다시 시작됐어요."));
    });
    this.pending.clear();
  }

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL("../workers/rec.worker.ts", import.meta.url), { type: "module" });
      this.worker.onmessage = (e: MessageEvent<{ id: number; ok: boolean; data?: unknown; error?: string }>) => {
        const p = this.pending.get(e.data.id);
        if (!p) return;
        clearTimeout(p.timer);
        this.pending.delete(e.data.id);
        if (e.data.ok) p.resolve(e.data.data);
        else p.reject(new Error(e.data.error || "Worker error"));
      };
      this.worker.onerror = (err) => {
        this.resetWorker(err.message || "추천 데이터를 불러오다 문제가 생겼어요.");
      };
    }
    return this.worker;
  }

  private call<T>(payload: Record<string, unknown>): Promise<T> {
    const id = ++this.seq;
    const w = this.ensureWorker();
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("로컬 제품 목록을 불러오는 데 시간이 오래 걸렸어요. 다시 시도해 주세요."));
      }, WORKER_CALL_TIMEOUT_MS);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      w.postMessage({ id, ...payload });
    });
  }

  load() {
    if (!this.initPromise) {
      const baseUrl = new URL("./data/", window.location.href).href;
      this.initPromise = this.call<{ count: number; synthetic: boolean; evalData: Record<string, unknown> | null }>({
        type: "LOAD",
        baseUrl,
      }).catch((err) => {
        this.initPromise = null;
        throw err;
      });
    }
    return this.initPromise;
  }

  reload() {
    this.resetWorker();
    return this.load();
  }

  search(query: string, limit = 15) {
    return this.call<CatalogProduct[]>({ type: "SEARCH", query, limit });
  }

  getByIds(ids: string[]) {
    return this.call<Record<string, CatalogProduct>>({ type: "GET_BY_IDS", ids });
  }

  coldStartPicks(k = 8) {
    return this.call<CatalogProduct[]>({ type: "COLD_START", k });
  }

  rank(ratings: Record<string, 1 | -1>, k = 10) {
    return this.call<{ items: RecItemResult[]; lowData: boolean; products: Record<string, CatalogProduct> }>({
      type: "RANK",
      ratings,
      k,
    });
  }

  radar(ratings: Record<string, 1 | -1>, threshold = 0.8, k?: number) {
    return this.call<{ items: RecItemResult[]; fewRatings: boolean; products: Record<string, CatalogProduct> }>({
      type: "RADAR",
      ratings,
      threshold,
      k,
    });
  }

  alternatives(productId: string, ratings: Record<string, 1 | -1>, k = 3) {
    return this.call<{ items: RecItemResult[]; products: Record<string, CatalogProduct> }>({
      type: "ALTERNATIVES",
      productId,
      ratings,
      k,
    });
  }

  sampleForDemo() {
    return this.call<Array<{ id: string; category: string; is_new?: boolean; flavor?: { sweet?: number; rich?: number; salty?: number; spicy?: number } }>>({
      type: "SAMPLE_FOR_DEMO",
    });
  }
}

export const recClient = new RecWorkerClient();
