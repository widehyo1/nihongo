import { describe, expect, it } from "vitest";
import { judgeLine } from "../../src/core/judge.ts";
import { unitStrokes } from "../../src/core/metrics.ts";

const u = (s: string) => [...s];

describe("judgeLine (원본 01 §5.3: 같은 위치끼리 비교)", () => {
  it("틀린 글자는 2, 맞은 글자는 1, 남은 글자는 0", () => {
    const r = judgeLine(u("ねこだ"), u("ねご"), "");
    expect(r.states).toEqual([1, 2, 0]);
    expect(r.tally).toEqual({ correctUnits: 1, typedUnits: 2, correctStrokes: 2 });
  });

  it("한 글자를 빠뜨리면 뒤가 모두 틀린다(다시 맞추지 않음)", () => {
    expect(judgeLine(u("abc"), u("ac"), "").states).toEqual([1, 2, 0]);
  });

  it("원문보다 길게 치면 넘친 글자는 틀린 입력으로 센다", () => {
    const r = judgeLine(u("あ"), u("あい"), "");
    expect(r.tally.typedUnits).toBe(2);
    expect(r.tally.correctUnits).toBe(1);
  });

  it("조합 중 로마자가 맞는 앞부분이면 부분 점수(상태 0, 맞은 글자로 셈)", () => {
    const r = judgeLine(u("かき"), u("か"), "k");
    expect(r.states).toEqual([1, 0]);
    expect(r.tally).toEqual({ correctUnits: 2, typedUnits: 2, correctStrokes: 3 });
  });

  it("조합 중 로마자가 맞지 않으면 그 자리는 틀림", () => {
    const r = judgeLine(u("かき"), u("か"), "t");
    expect(r.states).toEqual([1, 2]);
    expect(r.tally).toEqual({ correctUnits: 1, typedUnits: 2, correctStrokes: 2 });
  });
});

describe("unitStrokes: 가장 짧은 로마자 표기의 키 수", () => {
  it("기본 가나", () => {
    expect(unitStrokes(u("かしあ"))).toEqual([2, 2, 1]);
  });
  it("요음은 앞 글자에 (쌍 - 1), 작은 글자에 1", () => {
    expect(unitStrokes(u("ちゃ"))).toEqual([2, 1]);
    expect(unitStrokes(u("ふぁ"))).toEqual([1, 1]);
  });
  it("っ는 다음이 자음이면 1, ん은 다음이 모음·や행·な행이면 2 아니면 1", () => {
    expect(unitStrokes(u("きって"))).toEqual([2, 1, 2]);
    expect(unitStrokes(u("かんじ"))).toEqual([2, 1, 2]);
    expect(unitStrokes(u("かんい"))).toEqual([2, 2, 1]);
    expect(unitStrokes(u("ほん"))).toEqual([2, 1]);
  });
  it("기호와 반각 문자는 1", () => {
    expect(unitStrokes(u("。A"))).toEqual([1, 1]);
  });
});
