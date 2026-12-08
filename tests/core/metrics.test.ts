import { describe, expect, it } from "vitest";
import { accuracy, perMinute } from "../../src/core/metrics.ts";

describe("지표 (원본 01 §5.5)", () => {
  it("타/분 = 맞은 타수 × 60000 / 경과 ms", () => {
    expect(perMinute(300, 60000)).toBe(300);
    expect(perMinute(150, 30000)).toBe(300);
  });
  it("경과 0이면 0", () => {
    expect(perMinute(10, 0)).toBe(0);
  });
  it("정확도 = 맞은 단위 / 친 단위 × 100, 친 단위가 0이면 0", () => {
    expect(accuracy(9, 10)).toBe(90);
    expect(accuracy(0, 0)).toBe(0);
  });
});
