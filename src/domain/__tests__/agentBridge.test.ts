import { describe, expect, it } from "vitest";
import { answerHowToSort, buildAgentSnapshot, inboxToAction } from "../agentBridge";
import type { DailyItem } from "../daily";

const item = (id: string, label: string, resolvedAt: number | null = null): DailyItem => ({
  id,
  list: "shopping",
  label,
  errandKind: null,
  productId: null,
  scanId: null,
  addedAt: 0,
  resolvedAt,
  outcome: resolvedAt ? "done" : null,
});

describe("agent inbox commands", () => {
  it("turns a calendar request into an away window in minutes", () => {
    expect(inboxToAction({ tool: "add_calendar_event", args: { title: "회식", date: "2026-12-12", start: "19:00", end: "22:30" } })).toEqual({
      type: "calendar",
      day: "2026-12-12",
      startMin: 19 * 60,
      endMin: 22 * 60 + 30,
      title: "회식",
    });
  });

  it("refuses malformed or reversed times instead of writing a broken event", () => {
    expect(inboxToAction({ tool: "add_calendar_event", args: { title: "x", date: "12/12", start: "19:00", end: "20:00" } }).type).toBe("invalid");
    expect(inboxToAction({ tool: "add_calendar_event", args: { title: "x", date: "2026-12-12", start: "20:00", end: "19:00" } }).type).toBe("invalid");
    expect(inboxToAction({ tool: "run_command", args: { text: "  " } }).type).toBe("invalid");
    expect(inboxToAction({ tool: "delete_everything", args: {} }).type).toBe("invalid");
  });

  it("answers how to sort from the on-device dictionary", () => {
    const hit = answerHowToSort("과자 봉지");
    expect(hit.found).toBe(true);
    expect(hit.text).toContain("→");
    expect(answerHowToSort("존재하지않는물건xyz").found).toBe(false);
  });
});

describe("agent snapshot", () => {
  it("shares only upcoming events, open list items and recommended days within two weeks", () => {
    const now = new Date(2026, 11, 10, 9).getTime();
    const snap = buildAgentSnapshot({
      nowMs: now,
      region: { id: "11620", name: "서울 관악구" },
      recycleDays: ["화", "목"],
      recycleTime: "20:00",
      events: [
        { id: "past", summary: "지난 일", day: "2026-12-01", startTime: "10:00", endTime: "11:00", origin: "local" },
        { id: "soon", summary: "약속", day: "2026-12-12", startTime: "19:00", endTime: "21:00", origin: "local" },
        { id: "far", summary: "먼 일", day: "2027-02-01", startTime: "10:00", endTime: "11:00", origin: "local" },
      ],
      awayWindows: [],
      errands: [],
      shopping: [item("a", "우유"), item("b", "계란", 5)],
    });
    expect(snap.upcomingEvents.map((e) => e.id)).toEqual(["soon"]);
    expect(snap.shopping).toEqual([{ id: "a", label: "우유" }]);
    expect(snap.recommendedDays.length).toBeGreaterThan(0);
    expect(snap.recommendedDays.every((d) => d.day >= "2026-12-10" && d.day <= "2026-12-24")).toBe(true);
  });
});
