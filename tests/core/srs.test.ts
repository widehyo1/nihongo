import { describe, expect, it } from "vitest";
import { type Card, LAPSE_INTERVAL, gradeAnswer, isDue, isSlow, makeKey, newCard, parseKey, schedule } from "../../src/core/srs.ts";

const T0 = new Date("2026-12-08T00:00:00.000Z");
const at = (days: number) => new Date(T0.getTime() + days * 86400000);

describe("parseKey / makeKey", () => {
  it("단어 카드와 한자 카드 열쇠를 나눈다", () => {
    expect(parseKey("read:価格|かかく")).toEqual({ kind: "read", surface: "価格", reading: "かかく" });
    expect(parseKey("meaning:走る|はしる")).toEqual({ kind: "meaning", surface: "走る", reading: "はしる" });
    expect(parseKey("hunum:価")).toEqual({ kind: "hunum", char: "価" });
  });
  it("형식이 틀리면 null", () => {
    for (const k of ["価格", "read:価格", "read:価格|kakaku", "read:|かかく", "hunum:価格", "hunum:あ", "foo:価|か", "read:a|b|c"])
      expect(parseKey(k)).toBeNull();
  });
  it("makeKey는 읽기를 히라가나로 바꾼다", () => {
    expect(makeKey("write", "価格", "カカク")).toBe("write:価格|かかく");
    expect(makeKey("hunum", "価")).toBe("hunum:価");
  });
});

describe("schedule", () => {
  const c0 = (): Card => newCard("read:価格|かかく", T0);

  it("새 카드는 넣은 순간부터 대상이다", () => {
    const c = c0();
    expect(c).toMatchObject({ kind: "read", interval: 0, ease: 2.5, reps: 0, lapses: 0, due: T0.toISOString() });
    expect(isDue(c, T0)).toBe(true);
  });

  it("맞음: 1일 → 3일 → 간격 × ease", () => {
    let c = schedule(c0(), 2, T0);
    expect(c.interval).toBe(1);
    expect(c.due).toBe(at(1).toISOString());
    c = schedule(c, 2, at(1));
    expect(c.interval).toBe(3);
    c = schedule(c, 2, at(4));
    expect(c.interval).toBe(7.5);
    expect(c.reps).toBe(3);
    expect(c.last).toBe(at(4).toISOString());
  });

  it("틀림: 10분 뒤, ease −0.2(최소 1.3), reps 0", () => {
    let c = schedule(schedule(schedule(c0(), 2, T0), 2, at(1)), 0, at(4));
    expect(c.interval).toBe(LAPSE_INTERVAL);
    expect(c.due).toBe(new Date(at(4).getTime() + 10 * 60000).toISOString());
    expect(c).toMatchObject({ ease: 2.3, reps: 0, lapses: 1 });
    // 다시 맞으면 1일부터
    expect(schedule(c, 2, at(5)).interval).toBe(1);
    for (let i = 0; i < 10; i++) c = schedule(c, 0, at(5));
    expect(c.ease).toBe(1.3);
  });

  it("늦음: 간격 × 1.2, 최소 10분, reps 그대로", () => {
    const c = schedule(schedule(c0(), 2, T0), 1, at(1));
    expect(c.interval).toBeCloseTo(1.2);
    expect(c.reps).toBe(1);
    expect(schedule(c0(), 1, T0).interval).toBe(LAPSE_INTERVAL);
  });

  it("원래 카드는 바꾸지 않는다", () => {
    const c = c0();
    schedule(c, 0, T0);
    expect(c.lapses).toBe(0);
  });
});

describe("늦음 판정", () => {
  it("kpm이 평소의 절반 아래면 늦다", () => {
    // 6타 / 3초 = 120kpm
    expect(isSlow(6, 3000, 200)).toBe(false);
    expect(isSlow(6, 3000, 250)).toBe(true);
    expect(isSlow(6, 3000, 0)).toBe(false);
  });
  it("gradeAnswer", () => {
    expect(gradeAnswer({ correct: false, strokes: 6, ms: 100, usualKpm: 200 })).toBe(0);
    expect(gradeAnswer({ correct: true, hinted: true, strokes: 6, ms: 100, usualKpm: 200 })).toBe(1);
    expect(gradeAnswer({ correct: true, strokes: 6, ms: 10000, usualKpm: 200 })).toBe(1);
    expect(gradeAnswer({ correct: true, strokes: 0, ms: 10000, usualKpm: 200 })).toBe(2);
  });
});
