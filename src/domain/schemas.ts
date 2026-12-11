import { z } from "zod";

export const CategoryIdSchema = z.enum([
  "vinyl",
  "pet",
  "plastic",
  "paper",
  "carton",
  "can",
  "glass",
  "styro",
  "general",
  "food",
  "special",
  "bulky",
]);
export type CategoryId = z.infer<typeof CategoryIdSchema>;

export const DerivedMetaSchema = z.object({
  source_layer: z.enum(["L0", "L1", "L2", "L3"]),
  source_ids: z.array(z.string()),
  calc_name: z.string(),
  calc_version: z.string(),
  computed_at: z.number(),
});
export type DerivedMeta = z.infer<typeof DerivedMetaSchema>;

export const BaseEventSchema = z.object({
  id: z.string(),
  ts: z.number(),
  tz_offset_min: z.number(),
  schema_ver: z.literal(1),
});

export const VisionCandidateSchema = z.object({
  category: CategoryIdSchema,
  score: z.number(),
});

export const ScanRecordedPayloadSchema = z.object({
  item: z.string(),
  inputText: z.string(),
  category: CategoryIdSchema.nullable(),
  baseCategory: CategoryIdSchema.nullable(),
  material: z.string(),
  confidence: z.number(),
  hold: z.boolean(),
  contamination: z.boolean(),
  contaminationApplied: z.boolean(),
  source: z.enum(["camera", "album", "text", "chip", "unboxing", "v2_migration"]),
  via: z.enum(["vision", "ocr", "barcode", "chip", "keyword", "none"]),
  blobId: z.string().nullable(),
  piiBlurred: z.boolean().default(false),
  topCandidates: z.array(VisionCandidateSchema).default([]),
  ocrMarks: z.array(z.string()).default([]),
  barcode: z.string().nullable().default(null),
  matchedKey: z.string().default(""),
  steps: z.array(z.string()),
  caution: z.string(),
  ruleLayer: z.enum(["national", "sigungu", "home"]).default("national"),
});

export const DomainEventSchema = z.discriminatedUnion("type", [
  BaseEventSchema.extend({ type: z.literal("SCAN_RECORDED"), payload: ScanRecordedPayloadSchema }),
  BaseEventSchema.extend({
    type: z.literal("ASK_ANSWERED"),
    payload: z.object({
      scanId: z.string(),
      item: z.string(),
      chosenCat: CategoryIdSchema,
      ruleCat: CategoryIdSchema.nullable(),
      withoutHint: z.boolean(),
      correct: z.boolean(),
      userConfidence: z.enum(["sure", "unsure"]).default("sure"),
    }),
  }),
  BaseEventSchema.extend({
    type: z.literal("LABEL_CONFIRMED"),
    payload: z.object({ scanId: z.string(), category: CategoryIdSchema }),
  }),
  BaseEventSchema.extend({
    type: z.literal("LABEL_CORRECTED"),
    payload: z.object({
      scanId: z.string(),
      fromCat: CategoryIdSchema.nullable(),
      toCat: CategoryIdSchema,
      conflictWithRule: z.boolean(),
    }),
  }),
  BaseEventSchema.extend({
    type: z.literal("RULE_CONFLICT_DETECTED"),
    payload: z.object({
      scanId: z.string(),
      item: z.string(),
      userCat: CategoryIdSchema,
      officialCat: CategoryIdSchema,
      reason: z.string(),
    }),
  }),
  BaseEventSchema.extend({
    type: z.literal("QUIZ_ATTEMPTED"),
    payload: z.object({
      item: z.string(),
      category: CategoryIdSchema,
      chosenCat: CategoryIdSchema,
      correct: z.boolean(),
      withoutHint: z.boolean(),
      source: z.enum(["review_quiz", "minigame", "first_guess"]),
    }),
  }),
  BaseEventSchema.extend({
    type: z.literal("MASTERY_STAGE_CHANGED"),
    payload: z.object({
      category: CategoryIdSchema,
      prevStage: z.number().int().min(1).max(4),
      nextStage: z.number().int().min(1).max(4),
    }),
  }),
  BaseEventSchema.extend({
    type: z.literal("PRODUCT_LINKED"),
    payload: z.object({
      scanId: z.string(),
      productId: z.string().nullable(),
      barcode: z.string().nullable().default(null),
    }),
  }),
  BaseEventSchema.extend({
    type: z.literal("PRODUCT_RATED"),
    payload: z.object({
      productId: z.string(),
      rating: z.union([z.literal(1), z.literal(-1)]),
    }),
  }),
  BaseEventSchema.extend({
    type: z.literal("REGION_CHANGED"),
    payload: z.object({
      prevRegionId: z.string().nullable(),
      nextRegionId: z.string(),
      archivedItems: z.number().int().min(0),
    }),
  }),
  BaseEventSchema.extend({
    type: z.literal("HOME_SCHEDULE_CONFIRMED"),
    payload: z.object({
      regionId: z.string(),
      recycleDays: z.array(z.string()),
      recycleTime: z.string(),
      generalDays: z.array(z.string()),
      buildingNote: z.string(),
    }),
  }),
  BaseEventSchema.extend({
    type: z.literal("ACHIEVEMENT_UNLOCKED"),
    payload: z.object({
      achievementId: z.string(),
      rarity: z.string(),
      hidden: z.boolean(),
    }),
  }),
  BaseEventSchema.extend({
    type: z.literal("NOTIF_DISPATCHED"),
    payload: z.object({
      kind: z.enum(["schedule", "radar", "thanks"]),
      title: z.string(),
    }),
  }),
  BaseEventSchema.extend({
    type: z.literal("MINIGAME_FINISHED"),
    payload: z.object({
      score: z.number().int().min(0),
      missedItems: z.array(z.object({ item: z.string(), category: CategoryIdSchema })),
    }),
  }),
  BaseEventSchema.extend({
    type: z.literal("AWAY_WINDOWS_SET"),
    payload: z.object({
      day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      windows: z.array(z.object({ startMin: z.number().int().min(0).max(1440), endMin: z.number().int().min(0).max(1440) })),
      source: z.enum(["manual", "ics", "google"]),
    }),
  }),
  BaseEventSchema.extend({
    type: z.literal("DAILY_ITEM_ADDED"),
    payload: z.object({
      itemId: z.string(),
      list: z.enum(["errand", "shopping"]),
      label: z.string().max(40),
      errandKind: z.enum(["medicine", "battery", "lamp", "bag", "other"]).nullable(),
      productId: z.string().nullable(),
      scanId: z.string().nullable(),
    }),
  }),
  BaseEventSchema.extend({
    type: z.literal("DAILY_ITEM_RESOLVED"),
    payload: z.object({ itemId: z.string(), outcome: z.enum(["done", "removed"]), duringOuting: z.boolean().default(false) }),
  }),
  BaseEventSchema.extend({
    type: z.literal("BOARD_CARD_RESOLVED"),
    payload: z.object({ cardId: z.string(), outcome: z.enum(["done", "snooze", "skip"]) }),
  }),
  BaseEventSchema.extend({
    type: z.literal("AGENT_ACTION_RUN"),
    payload: z.object({
      runId: z.string(),
      trigger: z.enum(["auto", "tap", "command", "agent"]),
      kind: z.string().max(40),
      scope: z.string().max(60),
      summary: z.string().max(120),
      undo: z
        .discriminatedUnion("type", [
          z.object({
            type: z.literal("away"),
            day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
            prevWindows: z.array(z.object({ startMin: z.number().int().min(0).max(1440), endMin: z.number().int().min(0).max(1440) })),
          }),
          z.object({ type: z.literal("item"), itemId: z.string() }),
          z.object({
            type: z.literal("prefs"),
            prevRegionId: z.string().nullable(),
            prevSchedule: z
              .object({
                regionId: z.string(),
                recycleDays: z.array(z.string()),
                recycleTime: z.string(),
                generalDays: z.array(z.string()),
                buildingNote: z.string(),
                confirmedAt: z.number(),
              })
              .nullable(),
          }),
        ])
        .nullable(),
    }),
  }),
  BaseEventSchema.extend({
    type: z.literal("AGENT_ACTION_UNDONE"),
    payload: z.object({ runId: z.string() }),
  }),
  BaseEventSchema.extend({
    type: z.literal("HOUSEMATES_SET"),
    payload: z.object({ names: z.array(z.string().max(10)).max(6) }),
  }),
]);

export type DomainEvent = z.infer<typeof DomainEventSchema>;

export interface UserPrefs {
  skin: string;
  hat: string;
  room: string[];
  theme: "forest" | "sky" | "sunset";
  notify: boolean;
  quietStartHour: number;
  quietEndHour: number;
  regionId: string | null;
  homeSchedule: {
    regionId: string;
    recycleDays: string[];
    recycleTime: string;
    generalDays: string[];
    buildingNote: string;
    confirmedAt: number;
  } | null;
  graduatedConfirmed: Record<string, number>;
  movingBoxes: Array<{
    id: string;
    regionId: string;
    archivedAt: number;
    graduatedCats: CategoryId[];
    note: string;
  }>;
  weeklyReviewSeenAt: number | null;
  notifiedRadarIds: string[];
  agentAutopilot: boolean;
}

export const DEFAULT_PREFS: UserPrefs = {
  skin: "green",
  hat: "none",
  room: [],
  theme: "forest",
  notify: false,
  quietStartHour: 22,
  quietEndHour: 7,
  regionId: null,
  homeSchedule: null,
  graduatedConfirmed: {},
  movingBoxes: [],
  weeklyReviewSeenAt: null,
  notifiedRadarIds: [],
  agentAutopilot: true,
};
