import { describe, expect, it } from "vitest";
import { deriveAgentLog, parseAgentCommand, type RegionRef } from "../agentCommand";
import type { DomainEvent } from "../schemas";

const NOW = new Date(2025, 0, 6, 12, 0).getTime();
const REGIONS: RegionRef[] = [
  { id: "11620", sido: "서울특별시", sigungu: "관악구" },
  { id: "11140", sido: "서울특별시", sigungu: "중구" },
  { id: "26110", sido: "부산광역시", sigungu: "중구" },
  { id: "41110", sido: "경기도", sigungu: "수원시" },
];

describe("말로 맡기기 해석", () => {
  it("약속은 저녁 시간으로 읽는다", () => {
    expect(parseAgentCommand("오늘 7시부터 10시 반까지 약속", NOW, REGIONS)).toEqual({
      kind: "away", day: "2025-01-06", dayLabel: "오늘", startMin: 19 * 60, endMin: 22 * 60 + 30,
    });
  });

  it("끝 시각이 앞서면 오후로 읽고, 내일을 알아듣는다", () => {
    expect(parseAgentCommand("내일 9시부터 6시까지 출근", NOW, REGIONS)).toMatchObject({
      kind: "away", day: "2025-01-07", startMin: 9 * 60, endMin: 18 * 60,
    });
  });

  it("자정을 넘기는 일정은 그날 끝까지로 자른다", () => {
    expect(parseAgentCommand("밤 11시부터 1시까지 회식", NOW, REGIONS)).toMatchObject({ startMin: 23 * 60, endMin: 1440 });
  });

  it("폐건전지·봉투는 외출 보관함, 다 쓴 물건은 장보기로 보낸다", () => {
    expect(parseAgentCommand("건전지 버려야 해", NOW, REGIONS)).toMatchObject({ kind: "errand", errandKind: "battery" });
    expect(parseAgentCommand("종량제 봉투 다 떨어졌어", NOW, REGIONS)).toMatchObject({ kind: "errand", errandKind: "bag" });
    expect(parseAgentCommand("우유 다 먹었어", NOW, REGIONS)).toEqual({ kind: "shopping", label: "우유" });
  });

  it("버리는 법 질문은 물건 이름만 남겨 검색으로 보낸다", () => {
    expect(parseAgentCommand("건전지 어떻게 버려?", NOW, REGIONS)).toEqual({ kind: "sort", query: "건전지" });
    expect(parseAgentCommand("아이스팩은 어디에 버려", NOW, REGIONS)).toEqual({ kind: "sort", query: "아이스팩" });
  });

  it("이사는 시도 이름으로 같은 이름의 구를 구분한다", () => {
    expect(parseAgentCommand("부산 중구로 이사했어", NOW, REGIONS)).toMatchObject({ kind: "move", regionId: "26110" });
    expect(parseAgentCommand("수원으로 이사 왔어", NOW, REGIONS)).toMatchObject({ kind: "move", regionId: "41110" });
    expect(parseAgentCommand("이사했어", NOW, REGIONS).kind).toBe("unknown");
  });

  it("장보기 이름에 섞인 전화번호는 저장 전에 가린다", () => {
    const cmd = parseAgentCommand("010-1234-5678 우유 다 먹었어", NOW, REGIONS);
    expect(cmd.kind).toBe("shopping");
    expect(JSON.stringify(cmd)).not.toMatch(/1234/);
  });

  it("되돌리기를 알아듣는다", () => {
    expect(parseAgentCommand("방금 거 취소", NOW, REGIONS)).toEqual({ kind: "undo" });
  });
});

describe("도우미 실행 기록", () => {
  const ev = (id: string, ts: number, type: string, payload: unknown) =>
    ({ id, ts, tz_offset_min: 540, schema_ver: 1, type, payload }) as DomainEvent;

  it("되돌린 실행은 표시하고, 자동 처리했던 범위를 기억해 다시 하지 않게 한다", () => {
    const events = [
      ev("e1", 1, "AGENT_ACTION_RUN", { runId: "r1", trigger: "auto", kind: "schedule_fill", scope: "11620", summary: "a", undo: null }),
      ev("e2", 2, "AGENT_ACTION_RUN", { runId: "r2", trigger: "command", kind: "shopping_add", scope: "우유", summary: "b", undo: { type: "item", itemId: "i1" } }),
      ev("e3", 3, "AGENT_ACTION_UNDONE", { runId: "r1" }),
    ];
    const log = deriveAgentLog(events, 10);
    expect(log.runs.map((r) => [r.runId, r.undone])).toEqual([["r2", false], ["r1", true]]);
    expect(log.autoRanKinds.has("schedule_fill|11620")).toBe(true);
    expect(log.meta.source_ids).toEqual(["e1", "e2", "e3"]);
  });
});
