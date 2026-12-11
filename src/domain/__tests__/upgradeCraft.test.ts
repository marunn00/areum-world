import { describe, expect, it } from "vitest";
import {
  CURATED_CATEGORIES,
  CURATED_PRODUCTS,
  findCuratedAlternatives,
  toExactNutritionRows,
} from "../curatedCatalog";
import { computeGaussianRecognition } from "../gaussianVision";
import {
  buildGoogleCalendarTemplateUrl,
  buildGoogleOAuthUrl,
  buildIcsExportContent,
  googleEventsToAwayWindows,
  parseGoogleOAuthCallback,
  parseIcsEditableEvents,
  parsePastedCalendarText,
  type EditableCalendarEvent,
} from "../googleCalendar";
import {
  buildCadastralBuildings,
  estimateMonthlyEcoReward,
  latLonToKoreaMap,
  resolveRegionSpatialData,
} from "../localDropoff";
import { predictMeanTransition, type StepChoreography } from "../../shared/three/handRig";

describe("7×8 Convenience-Store Top-56 Curated Catalog (Zero-Missing & Balanced Gate)", () => {
  it("contains exactly 7 categories with 8 unique products each (56 total), unique ranks 1..56, balanced quartiles, and zero missing values", () => {
    expect(CURATED_CATEGORIES).toHaveLength(7);
    expect(CURATED_PRODUCTS).toHaveLength(56);

    const ids = new Set<string>();
    const names = new Set<string>();
    const ranks = new Set<number>();
    for (const cat of CURATED_CATEGORIES) {
      const items = CURATED_PRODUCTS.filter((p) => p.category === cat.id);
      expect(items).toHaveLength(8);
    }

    for (const p of CURATED_PRODUCTS) {
      expect(ids.has(p.id)).toBe(false);
      ids.add(p.id);
      expect(names.has(p.name)).toBe(false);
      names.add(p.name);
      expect(p.cvsRank).toBeGreaterThanOrEqual(1);
      expect(p.cvsRank).toBeLessThanOrEqual(56);
      expect(ranks.has(p.cvsRank)).toBe(false);
      ranks.add(p.cvsRank);
      expect(p.name.trim().length).toBeGreaterThan(2);
      expect(p.brand.trim().length).toBeGreaterThan(0);
      expect(p.twin.formBadge.trim().length).toBeGreaterThan(1);
      expect(p.twin.packagingDetail.trim().length).toBeGreaterThan(5);
      expect(p.disposalSteps).toHaveLength(3);

      const rows = toExactNutritionRows(p.nutrition);
      expect(rows).toHaveLength(8);
      for (const r of rows) {
        expect(typeof r.value).toBe("number");
        expect(Number.isFinite(r.value)).toBe(true);
        expect((r.value as number) >= 0).toBe(true);
        expect(typeof r.dvPct).toBe("number");
        expect(Number.isFinite(r.dvPct)).toBe(true);
      }

      const alts = findCuratedAlternatives(p);
      expect(alts).toHaveLength(3);
      expect(alts.every((a) => a.id !== p.id)).toBe(true);
    }

    // Quartile balance check: every 14-rank bucket has exactly 2 items per category
    for (let q = 0; q < 4; q++) {
      const lo = q * 14 + 1;
      const hi = (q + 1) * 14;
      const bucket = CURATED_PRODUCTS.filter((p) => p.cvsRank >= lo && p.cvsRank <= hi);
      expect(bucket).toHaveLength(14);
      for (const cat of CURATED_CATEGORIES) {
        expect(bucket.filter((p) => p.category === cat.id)).toHaveLength(2);
      }
    }
  });
});

describe("3-Stage Gaussian Feature-Vector Recognition", () => {
  function makeSyntheticPatch(r: number, g: number, b: number, edgeVal = 20) {
    const w = 48;
    const h = 48;
    const rgba = new Uint8ClampedArray(w * h * 4);
    const lum = new Float32Array(w * h);
    const edge = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = r;
      rgba[i * 4 + 1] = g;
      rgba[i * 4 + 2] = b;
      rgba[i * 4 + 3] = 255;
      lum[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      edge[i] = edgeVal;
    }
    return { rgba, lum, edge, w, h };
  }

  it("extracts orthogonal eigenvectors, valid 1σ/2σ ellipses, and classifies kraft cardboard as paper", () => {
    const { rgba, lum, edge, w, h } = makeSyntheticPatch(182, 136, 92, 24);
    const rep = computeGaussianRecognition(rgba, lum, edge, w, h, { x: 0.1, y: 0.15, w: 0.5, h: 0.4 }, {
      stainRatio: 0.0,
      edgeDensity: 0.2,
      piiSuspected: true,
    });

    expect(rep.stages).toHaveLength(3);
    expect(rep.spatial.rx2).toBeGreaterThan(rep.spatial.rx1);
    expect(rep.spatial.ry2).toBeGreaterThan(rep.spatial.ry1);
    // Eigenvectors v1 and v2 must be orthogonal
    const dot = rep.spatial.v1[0] * rep.spatial.v2[0] + rep.spatial.v1[1] * rep.spatial.v2[1];
    expect(Math.abs(dot)).toBeLessThan(0.02);
    expect(rep.topCategory).toBe("paper");
    expect(rep.topConfidence).toBeGreaterThan(35);
    expect(rep.keypoints.length).toBeGreaterThanOrEqual(2);
  });

  it("triggers Stage-3 stain refinement gate to route heavily red-stained items to general", () => {
    const { rgba, lum, edge, w, h } = makeSyntheticPatch(195, 62, 48, 30);
    const rep = computeGaussianRecognition(rgba, lum, edge, w, h, { x: 0.2, y: 0.2, w: 0.4, h: 0.4 }, {
      stainRatio: 0.35,
      edgeDensity: 0.22,
      piiSuspected: false,
    });

    expect(rep.topCategory).toBe("general");
    expect(rep.refinementNotes.some((n) => n.includes("오염 게이트"))).toBe(true);
  });
});

describe("Mean-Scene Intermediate Hand Transition Predictor", () => {
  const stepA: StepChoreography = {
    gesture: "rinse_hold",
    handPos: [0.4, -0.1, 0.3],
    handRot: [0.2, -0.4, 0.4],
    water: 1,
    deform: 0,
    detach: 0,
    actionLabel: "물로 헹구기",
  };
  const stepB: StepChoreography = {
    gesture: "press_crush",
    handPos: [0.4, 0.1, 0.5],
    handRot: [-0.2, -0.2, 0.2],
    water: 0,
    deform: 1,
    detach: 1,
    actionLabel: "주름 압착",
  };

  it("predicts a raised anticipation arc and blended water/deform state at midpoint u=0.5", () => {
    const mid = predictMeanTransition(stepA, stepB, 0.5, 0);
    const linearY = (stepA.handPos[1] + stepB.handPos[1]) * 0.5;
    expect(mid.isPredictingMid).toBe(true);
    expect(mid.pose.position[1]).toBeGreaterThan(linearY + 0.15);
    expect(mid.water).toBeCloseTo(0.5, 2);
    expect(mid.deform).toBeCloseTo(0.5, 2);
    expect(mid.statusLabel).toContain("중간 동작 예측");

    const end = predictMeanTransition(stepA, stepB, 1.0, 0);
    expect(end.isPredictingMid).toBe(false);
    expect(end.water).toBe(0);
    expect(end.deform).toBe(1);
    expect(end.statusLabel).toBe("주름 압착");

    // Gesture interaction produces continuous dynamic squeeze motion over time (not static hovering)
    const endLater = predictMeanTransition(stepA, stepB, 1.0, 1.1);
    expect(endLater.pose.position[0]).not.toBeCloseTo(end.pose.position[0], 2);

    // Resting/open posture automatically fades opacity and recedes backward along Z
    const restStep: StepChoreography = {
      gesture: "open",
      handPos: [0.5, 0.2, 0.3],
      handRot: [0, 0, 0],
      water: 0,
      deform: 0,
      detach: 0,
      actionLabel: "완성 확인",
    };
    const rested = predictMeanTransition(stepB, restStep, 1.0, 0.5);
    expect(rested.pose.opacity).toBeLessThan(0.25);
    expect(rested.pose.recedeZ).toBeLessThan(-0.2);
  });
});

describe("Google Calendar OAuth 2.0 & Live Editable Event Sync", () => {
  it("builds valid Google OAuth URL, verifies CSRF state on callback, and converts events to away windows", () => {
    const url = buildGoogleOAuthUrl(
      "12345-test.apps.googleusercontent.com",
      "nonce_abc",
      "http://localhost:4174/"
    );
    expect(url).toContain("https://accounts.google.com/o/oauth2/v2/auth?");
    expect(url).toContain("calendar.events");
    expect(url).toContain("state=nonce_abc");

    const ok = parseGoogleOAuthCallback("#access_token=tok_xyz&expires_in=3600&state=nonce_abc", "nonce_abc");
    expect(ok?.accessToken).toBe("tok_xyz");
    const badState = parseGoogleOAuthCallback("#access_token=tok_xyz&state=wrong", "nonce_abc");
    expect(badState).toBeNull();

    const evs: EditableCalendarEvent[] = [
      { id: "e1", summary: "저녁 약속", day: "2026-12-11", startTime: "19:00", endTime: "21:30", origin: "google" },
      { id: "e2", summary: "겹치는 모임", day: "2026-12-11", startTime: "21:00", endTime: "22:00", origin: "google" },
    ];
    const windows = googleEventsToAwayWindows(evs);
    expect(windows).toHaveLength(1);
    expect(windows[0].startMin).toBe(19 * 60);
    expect(windows[0].endMin).toBe(22 * 60);

    // Zero-OAuth 1-click Google Calendar template URL
    const tpl = buildGoogleCalendarTemplateUrl({
      summary: "재활용 배출",
      day: "2026-12-12",
      startTime: "20:00",
      endTime: "20:30",
    });
    expect(tpl).toContain("calendar.google.com/calendar/render?action=TEMPLATE");
    expect(tpl).toContain("20261212T200000%2F20261212T203000");

    // Multi-format Korean/ISO pasted text parser
    const nowMs = new Date(2026, 11, 11, 12, 0, 0).getTime();
    const pasted = parsePastedCalendarText("내일 오후 7시 반부터 10시 저녁 약속\n2026-12-13 14:00~16:30 팀 미팅", nowMs);
    expect(pasted).toHaveLength(2);
    expect(pasted[0].day).toBe("2026-12-12");
    expect(pasted[0].startTime).toBe("19:30");
    expect(pasted[0].endTime).toBe("22:00");
    expect(pasted[1].day).toBe("2026-12-13");
    expect(pasted[1].startTime).toBe("14:00");
    expect(pasted[1].endTime).toBe("16:30");

    // Roundtrip .ics export & parse
    const ics = buildIcsExportContent(pasted);
    expect(ics).toContain("BEGIN:VCALENDAR");
    const parsedBack = parseIcsEditableEvents(ics, nowMs, 14);
    expect(parsedBack).toHaveLength(2);
    expect(parsedBack[0].startTime).toBe("19:30");
  });
});

describe("3-Scale Cadastral 3D Map & Local Dropoff Engine", () => {
  it("resolves regional coordinates, generates simplified cadastral buildings with realistic heights, and computes eco-rewards", () => {
    const pt = latLonToKoreaMap(37.2636, 127.0286);
    expect(pt.x).toBeGreaterThan(-1.6);
    expect(pt.x).toBeLessThan(1.6);
    expect(pt.z).toBeGreaterThan(-2.3);
    expect(pt.z).toBeLessThan(2.3);

    const spatial = resolveRegionSpatialData(null, null);
    expect(spatial.dropoffs.length).toBeGreaterThanOrEqual(4);

    const villa = buildCadastralBuildings("경기도 수원시", "villa");
    const apt = buildCadastralBuildings("경기도 수원시", "apt");
    const homeVilla = villa.find((b) => b.role === "home")!;
    const homeApt = apt.find((b) => b.role === "home")!;
    expect(villa.length).toBeGreaterThanOrEqual(8);
    expect(homeApt.heightM).toBeGreaterThan(homeVilla.heightM);
    expect(homeApt.floors).toBe(15);

    const reward = estimateMonthlyEcoReward(10, 30);
    expect(reward.monthlyPointsWon).toBe(400);
    expect(reward.toiletPaperRolls).toBe(1);
    expect(reward.co2SavedKg).toBeGreaterThan(0);
  });
});
