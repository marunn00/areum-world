import { describe, expect, it } from "vitest";
import { EVENT_DEDUP_WINDOW_MS, buildEventFingerprint } from "@/core/db";

describe("offlineIntegrity", () => {
  it("같은 이벤트 타입과 페이로드는 동일한 중복 지문을 만든다", () => {
    const a = buildEventFingerprint("SCAN_RECORDED", { item: "투명 페트병", category: "pet" });
    const b = buildEventFingerprint("SCAN_RECORDED", { item: "투명 페트병", category: "pet" });
    const c = buildEventFingerprint("SCAN_RECORDED", { item: "맥주캔", category: "can" });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("중복 저장 방지 구간 상수는 양수 밀리초로 명시된다", () => {
    expect(EVENT_DEDUP_WINDOW_MS).toBeGreaterThanOrEqual(500);
    expect(EVENT_DEDUP_WINDOW_MS).toBeLessThanOrEqual(5000);
  });
});
