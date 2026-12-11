import { describe, expect, it } from "vitest";
import { resolveSortVisual } from "../sortVisual";

describe("정리 보드 3D 모형 연결", () => {
  it("투명 페트병은 단계마다 라벨 제거·압착 모습을 거쳐 수거함 장면으로 끝난다", () => {
    const v = resolveSortVisual("투명 페트병", "pet", 4);
    expect(v.model).toBe("pet");
    expect(v.frames).toEqual([0, 1, 2, "bin"]);
    expect(v.bin).toBe("pet");
  });

  it("보냉상자처럼 이름에 상자가 있어도 일반쓰레기면 택배상자 모형을 보여 주지 않는다", () => {
    const v = resolveSortVisual("보냉용 택배상자(은박·비닐 안감)", "general", 2);
    expect(v.model).toBeNull();
    expect(v.bin).toBe("general");
  });

  it("분류가 아직 정해지지 않아도 마지막 단계에 모형에 맞는 수거함을 보여 준다", () => {
    const v = resolveSortVisual("투명 페트병", null, 4);
    expect(v.frames[3]).toBe("bin");
    expect(v.bin).toBe("pet");
  });

  it("이름으로 못 찾으면 분류로 모형을 고르고, 단계 수가 많으면 마지막 장면을 이어 쓴다", () => {
    const v = resolveSortVisual("이름 모를 상자", "paper", 5);
    expect(v.model).toBe("box");
    expect(v.frames).toEqual([1, 2, "bin", "bin", "bin"]);
  });

  it("스티로폼 상자도 마지막 단계에 수거함 장면을 보여 준다", () => {
    const v = resolveSortVisual("스티로폼", "styro", 3);
    expect(v.model).toBe("styro");
    expect(v.frames).toEqual([1, 2, "bin"]);
    expect(v.bin).toBe("styro");
  });
});
