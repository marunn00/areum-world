import Dexie, { type Table } from "dexie";
import {
  DEFAULT_PREFS,
  DomainEventSchema,
  type CategoryId,
  type DomainEvent,
  type UserPrefs,
} from "@/domain/schemas";
import { CATS, HOLD_T, KB, RECYCLABLE_DIRTY, guideFor, matchKB } from "@/domain/kb";
import { eventBus } from "./eventBus";

export interface MediaBlobRow {
  id: string;
  ts: number;
  blob: Blob;
  mime: string;
}

export interface BarcodeDictRow {
  barcode: string;
  productId: string;
  productName: string;
  brand: string;
  confirmedAt: number;
  confirmCount: number;
  source: "user_confirmed";
}

export interface KvRow {
  key: string;
  value: unknown;
  updatedAt: number;
}

class AreumV3DB extends Dexie {
  events!: Table<DomainEvent, string>;
  mediaBlobs!: Table<MediaBlobRow, string>;
  barcodeDict!: Table<BarcodeDictRow, string>;
  kvState!: Table<KvRow, string>;

  constructor() {
    super("areum_v3_db");
    this.version(1).stores({
      events: "id, ts, type",
      mediaBlobs: "id, ts",
      barcodeDict: "barcode, productId, confirmedAt",
      kvState: "key",
    });
  }
}

export const db = new AreumV3DB();

let idCounter = 0;
export function makeId(prefix = "ev"): string {
  idCounter = (idCounter + 1) % 9999;
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36).padStart(3, "0")}_${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

export const EVENT_DEDUP_WINDOW_MS = 1200; // 더블탭 중복 저장 방지 구간

export interface PreRestoreSnapshot {
  savedAt: number;
  prefs: UserPrefs;
  events: DomainEvent[];
  barcodeDict: BarcodeDictRow[];
}

export function buildEventFingerprint(type: string, payload: unknown): string {
  return `${type}:${JSON.stringify(payload)}`;
}

let lastAppendRecord: { fp: string; ts: number; event: DomainEvent } | null = null;

export function resetEventDedupCache() {
  lastAppendRecord = null;
}

/**
 * L0 불변 이벤트 추가 (Zod 스키마 검증 후 append-only 저장 + EventBus 발행)
 */
export async function appendEvent<T extends DomainEvent["type"]>(
  type: T,
  payload: Extract<DomainEvent, { type: T }>["payload"],
  customTs?: number
): Promise<Extract<DomainEvent, { type: T }>> {
  const ts = customTs ?? Date.now();
  const fp = buildEventFingerprint(type, payload);
  if (
    customTs == null &&
    lastAppendRecord &&
    lastAppendRecord.fp === fp &&
    Math.abs(ts - lastAppendRecord.ts) <= EVENT_DEDUP_WINDOW_MS
  ) {
    return lastAppendRecord.event as Extract<DomainEvent, { type: T }>;
  }
  const raw = {
    id: makeId(type.toLowerCase().slice(0, 4)),
    ts,
    tz_offset_min: -new Date(ts).getTimezoneOffset(),
    schema_ver: 1 as const,
    type,
    payload,
  };
  const parsed = DomainEventSchema.parse(raw) as Extract<DomainEvent, { type: T }>;
  await db.events.add(parsed);
  if (customTs == null) {
    lastAppendRecord = { fp, ts, event: parsed };
  }
  eventBus.emit(parsed);
  return parsed;
}

export async function savePreRestoreSnapshot(): Promise<PreRestoreSnapshot> {
  const [events, prefs, barcodeDict] = await Promise.all([
    db.events.toArray(),
    loadPrefs(),
    db.barcodeDict.toArray(),
  ]);
  const snapshot: PreRestoreSnapshot = { savedAt: Date.now(), prefs, events, barcodeDict };
  await db.kvState.put({ key: "pre_restore_snapshot", value: snapshot, updatedAt: snapshot.savedAt });
  return snapshot;
}

export async function loadPreRestoreSnapshot(): Promise<PreRestoreSnapshot | null> {
  const row = await db.kvState.get("pre_restore_snapshot");
  if (!row || !row.value || typeof row.value !== "object") return null;
  const v = row.value as Partial<PreRestoreSnapshot>;
  if (!Array.isArray(v.events) || !v.prefs || typeof v.savedAt !== "number") return null;
  return v as PreRestoreSnapshot;
}

export async function rollbackLastRestore(): Promise<{ restoredEvents: number } | null> {
  const snap = await loadPreRestoreSnapshot();
  if (!snap) return null;
  const parsed = DomainEventSchema.array().parse(snap.events);
  await db.transaction("rw", db.events, db.kvState, db.barcodeDict, async () => {
    await db.events.clear();
    if (parsed.length) await db.events.bulkAdd(parsed);
    await db.kvState.put({ key: "user_prefs", value: snap.prefs, updatedAt: Date.now() });
    await db.barcodeDict.clear();
    if (Array.isArray(snap.barcodeDict) && snap.barcodeDict.length) {
      await db.barcodeDict.bulkAdd(snap.barcodeDict);
    }
    await db.kvState.delete("pre_restore_snapshot");
  });
  resetEventDedupCache();
  return { restoredEvents: parsed.length };
}

export async function saveThumbnailBlob(blob: Blob): Promise<string> {
  const id = makeId("img");
  await db.mediaBlobs.add({ id, ts: Date.now(), blob, mime: blob.type || "image/jpeg" });
  return id;
}

export async function loadPrefs(): Promise<UserPrefs> {
  const row = await db.kvState.get("user_prefs");
  if (!row || !row.value || typeof row.value !== "object") return { ...DEFAULT_PREFS };
  return { ...DEFAULT_PREFS, ...(row.value as Partial<UserPrefs>) };
}

export async function updatePrefs(patch: Partial<UserPrefs>): Promise<UserPrefs> {
  const cur = await loadPrefs();
  const next: UserPrefs = { ...cur, ...patch };
  await db.kvState.put({ key: "user_prefs", value: next, updatedAt: Date.now() });
  return next;
}

export async function upsertBarcodeMapping(barcode: string, productId: string, productName: string, brand: string) {
  const existing = await db.barcodeDict.get(barcode);
  await db.barcodeDict.put({
    barcode,
    productId,
    productName,
    brand,
    confirmedAt: Date.now(),
    confirmCount: (existing?.confirmCount ?? 0) + 1,
    source: "user_confirmed",
  });
}

/**
 * 기존 로컬 HTML(areum_v2) localStorage → Dexie 5층 DB 1회 멱등 무손실 이전
 */
export async function migrateV2ToV3(): Promise<{ migrated: boolean; count: number }> {
  const flag = await db.kvState.get("v2_migrated_at");
  if (flag) return { migrated: false, count: 0 };
  try {
    const raw = localStorage.getItem("areum_v2");
    if (!raw) return { migrated: false, count: 0 };
    const old = JSON.parse(raw);
    let count = 0;
    if (Array.isArray(old.records)) {
      for (const r of old.records) {
        const cat = r.category && r.category in CATS ? (r.category as CategoryId) : null;
        let blobId: string | null = null;
        if (typeof r.thumb === "string" && r.thumb.startsWith("data:image")) {
          try {
            const resp = await fetch(r.thumb);
            const blob = await resp.blob();
            blobId = await saveThumbnailBlob(blob);
          } catch {
            blobId = null;
          }
        }
        const scanEv = await appendEvent(
          "SCAN_RECORDED",
          {
            item: String(r.item || "(이전 기록)"),
            inputText: String(r.text || ""),
            category: cat,
            baseCategory: cat,
            material: String(r.material || (cat ? CATS[cat].mat : "")),
            confidence: Number(r.confidence ?? 0.5),
            hold: Boolean(r.hold),
            contamination: Boolean(r.contamination),
            contaminationApplied: false,
            source: "v2_migration",
            via: "keyword",
            blobId,
            piiBlurred: false,
            topCandidates: [],
            ocrMarks: [],
            barcode: null,
            matchedKey: "",
            steps: Array.isArray(r.steps) ? r.steps : cat ? guideFor(cat).steps : [],
            caution: String(r.caution || ""),
            ruleLayer: "national",
          },
          Number(r.ts) || Date.now()
        );
        count++;
        const fc = r.finalCategory && r.finalCategory in CATS ? (r.finalCategory as CategoryId) : cat;
        if (r.status === "confirmed" && fc) {
          await appendEvent("LABEL_CONFIRMED", { scanId: scanEv.id, category: fc }, (Number(r.ts) || Date.now()) + 10);
        } else if (r.status === "corrected" && fc) {
          await appendEvent(
            "LABEL_CORRECTED",
            { scanId: scanEv.id, fromCat: cat, toCat: fc, conflictWithRule: false },
            (Number(r.ts) || Date.now()) + 10
          );
        }
        if (r.productId) {
          await appendEvent("PRODUCT_LINKED", { scanId: scanEv.id, productId: String(r.productId), barcode: null }, (Number(r.ts) || Date.now()) + 20);
        }
      }
    }
    if (old.ratings && typeof old.ratings === "object") {
      for (const [pid, v] of Object.entries(old.ratings)) {
        if (v === 1 || v === -1) {
          await appendEvent("PRODUCT_RATED", { productId: pid, rating: v });
        }
      }
    }
    if (old.equipped) {
      await updatePrefs({
        skin: old.equipped.skin || "green",
        hat: old.equipped.hat || "none",
        room: Array.isArray(old.equipped.room) ? old.equipped.room : [],
        theme: ["forest", "sky", "sunset"].includes(old.equipped.theme) ? old.equipped.theme : "forest",
      });
    }
    await db.kvState.put({ key: "v2_migrated_at", value: Date.now(), updatedAt: Date.now() });
    return { migrated: true, count };
  } catch (err) {
    console.warn("[migrateV2ToV3] skipped due to parse error", err);
    return { migrated: false, count: 0 };
  }
}

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 결정론적 14일 데모 데이터 적재 (시드 고정, 기존 L0 초기화 후 적재)
 */
export async function seedDemoData(catalogSample: Array<{ id: string; category: string; is_new?: boolean; flavor?: { sweet?: number; rich?: number; salty?: number; spicy?: number } }> = []) {
  await db.events.clear();
  await db.mediaBlobs.clear();

  const rnd = mulberry32(20261202);
  const pick = <T,>(arr: T[]): T => arr[Math.floor(rnd() * arr.length)];
  const texts = [
    "커피 봉지", "과자 봉지", "투명 페트병", "생수병", "우유팩", "택배상자", "배달 용기",
    "컵라면", "맥주캔", "소주병", "깨진 스티로폼", "치킨뼈", "젤 아이스팩", "건전지",
    "남은 음식", "영수증", "랩", "보냉상자", "의자", "뭔지 모르겠어요",
  ];
  const hours = [8, 9, 12, 13, 18, 19, 20, 21, 22];
  const jobs: Array<{ ts: number; da: number; text: string }> = [];
  const now = Date.now();

  for (let da = 13; da >= 0; da--) {
    const n = da < 6 ? 2 + Math.floor(rnd() * 2) : 1 + Math.floor(rnd() * 2);
    for (let i = 0; i < n; i++) {
      const d = new Date(now);
      d.setDate(d.getDate() - da);
      d.setHours(pick(hours), Math.floor(rnd() * 55), 0, 0);
      if (da === 0 && d.getTime() > now) d.setHours(Math.max(0, new Date(now).getHours() - 1));
      jobs.push({ ts: d.getTime(), da, text: pick(texts) });
    }
  }
  jobs.sort((a, b) => a.ts - b.ts);

  const oldCat = catalogSample.filter((p) => !p.is_new);
  const snackCats: CategoryId[] = ["vinyl", "pet", "can", "carton", "plastic", "glass"];
  const allCatIds = Object.keys(CATS) as CategoryId[];

  for (const j of jobs) {
    const m = matchKB(j.text);
    const dirty = rnd() < 0.14;
    let cat: CategoryId | null = m.entry ? m.entry.cat : null;
    const baseCat = cat;
    let applied = false;
    if (dirty && cat && RECYCLABLE_DIRTY.includes(cat)) {
      cat = "general";
      applied = true;
    }
    const conf = m.entry ? Math.min(0.92, 0.52 + 0.06 * m.len) : 0.18;
    const hold = conf < HOLD_T || !cat;
    const g = cat ? guideFor(cat) : null;

    const scanEv = await appendEvent(
      "SCAN_RECORDED",
      {
        item: m.entry ? m.entry.item : j.text,
        inputText: j.text,
        category: cat,
        baseCategory: baseCat,
        material: cat ? CATS[cat].mat : "",
        confidence: Number(conf.toFixed(2)),
        hold,
        contamination: dirty,
        contaminationApplied: applied,
        source: "text",
        via: m.entry ? "keyword" : "none",
        blobId: null,
        piiBlurred: false,
        topCandidates: hold
          ? [
              { category: "general", score: 0.41 },
              { category: "vinyl", score: 0.31 },
              { category: "plastic", score: 0.22 },
            ]
          : [],
        ocrMarks: [],
        barcode: null,
        matchedKey: m.key,
        steps: applied
          ? ["헹궈도 지워지지 않는 이물질이 묻었어요", "재활용이 어려워 종량제 봉투에 담아 버려요"]
          : m.entry?.steps || g?.steps || [],
        caution: applied && baseCat
          ? `깨끗이 헹궈 이물질이 빠지면 '${CATS[baseCat].name}'으로 버릴 수 있어요.`
          : m.entry?.caution || "",
        ruleLayer: "national",
      },
      j.ts
    );

    if (oldCat.length && cat && snackCats.includes(cat) && rnd() < 0.55) {
      await appendEvent("PRODUCT_LINKED", { scanId: scanEv.id, productId: pick(oldCat).id, barcode: null }, j.ts + 300);
    }
    if (j.da === 0) continue;

    const r = rnd();
    if (hold) {
      if (r < 0.7) {
        await appendEvent("LABEL_CORRECTED", { scanId: scanEv.id, fromCat: cat, toCat: "general", conflictWithRule: false }, j.ts + 600);
      }
    } else if (cat && r < 0.65) {
      await appendEvent("LABEL_CONFIRMED", { scanId: scanEv.id, category: cat }, j.ts + 600);
    } else if (cat && r < 0.85) {
      const alt = pick(allCatIds.filter((c) => c !== cat));
      await appendEvent("LABEL_CORRECTED", { scanId: scanEv.id, fromCat: cat, toCat: alt, conflictWithRule: false }, j.ts + 600);
    }
  }

  // 독립 시도(퀴즈) 몇 건 추가 → UM2(독립 정답률)과 도움 줄이기 2~3단계 시연
  const quizSamples = KB.slice(0, 6);
  for (let i = 0; i < quizSamples.length; i++) {
    const e = quizSamples[i];
    const ok = i !== 2;
    await appendEvent(
      "QUIZ_ATTEMPTED",
      {
        item: e.item,
        category: e.cat,
        chosenCat: ok ? e.cat : "general",
        correct: ok,
        withoutHint: true,
        source: "review_quiz",
      },
      now - (6 - i) * 864e5 + 3600000
    );
  }

  // 데모 제품 평가 (달고 고소한 과자 선호, 짜고 매운 라면 비선호)
  if (oldCat.length) {
    const likes = oldCat
      .filter((p) => ["과자", "초콜릿·사탕", "빵"].includes(p.category))
      .sort((a, b) => (b.flavor?.sweet || 0) + (b.flavor?.rich || 0) - ((a.flavor?.sweet || 0) + (a.flavor?.rich || 0)))
      .slice(0, 10);
    const hates = oldCat
      .filter((p) => p.category === "라면·간편식")
      .sort((a, b) => (b.flavor?.salty || 0) + (b.flavor?.spicy || 0) - ((a.flavor?.salty || 0) + (a.flavor?.spicy || 0)))
      .slice(0, 4);
    for (const p of likes) await appendEvent("PRODUCT_RATED", { productId: p.id, rating: 1 }, now - 864e5);
    for (const p of hates) await appendEvent("PRODUCT_RATED", { productId: p.id, rating: -1 }, now - 864e5);
  }
}

export async function resetAllData() {
  await db.events.clear();
  await db.mediaBlobs.clear();
  await db.barcodeDict.clear();
  await db.kvState.clear();
  // 초기화 직후 새로고침 시 구버전 localStorage(areum_v2)가 다시 부활하지 않도록 마커 유지
  await db.kvState.put({ key: "v2_migrated_at", value: Date.now(), updatedAt: Date.now() });
}
