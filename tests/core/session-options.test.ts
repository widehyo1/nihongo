import { describe, expect, it } from "vitest";
import { createSession, dispatch, snapshot, type Session, type SessionOptions } from "../../src/core/session.ts";
import { summarize } from "../../src/core/summary.ts";
import { buildTarget, parseLine } from "../../src/core/text.ts";

const lines = (...xs: string[]) => xs.map((x) => buildTarget(parseLine(x)));
const base: SessionOptions = { linesPerPage: 5, mode: "free", testMs: 300000 };
function typeKeys(s: Session, keys: string, now: number): Session {
  for (const k of keys) s = dispatch(s, { type: "key", key: k }, now);
  return s;
}

describe("enterOnly=false: 줄을 채운 뒤 Space로도 다음 줄 (원본 01 §5.4)", () => {
  it("Space로 줄을 넘긴다", () => {
    let s = createSession(lines("か", "き"), { ...base, enterOnly: false });
    s = typeKeys(s, "ka ", 0);
    expect(s.lineIdx).toBe(1);
  });
  it("기본값(enterOnly=true)에서는 Space가 글자로 들어간다", () => {
    let s = createSession(lines("か", "き"), base);
    s = typeKeys(s, "ka ", 0);
    expect(s.lineIdx).toBe(0);
    expect(s.input.committed).toEqual(["か", " "]);
  });
});

describe("autoAdvance: 줄을 다 치면 자동으로 다음 줄", () => {
  it("마지막 글자가 확정되면 넘어간다", () => {
    let s = createSession(lines("かき", "く"), { ...base, autoAdvance: true });
    s = typeKeys(s, "kaki", 0);
    expect(s.lineIdx).toBe(1);
  });
  it("ん이 조합 중(n)이면 기다린다", () => {
    let s = createSession(lines("ほん", "く"), { ...base, autoAdvance: true });
    s = typeKeys(s, "hon", 0);
    expect(s.lineIdx).toBe(0);
    s = typeKeys(s, "n", 0);
    expect(s.lineIdx).toBe(1);
  });
});

describe("일시 정지 (쪽마다 결과 보기)", () => {
  it("멈춘 시간은 경과 시간에서 빠진다", () => {
    let s = createSession(lines("か", "き"), base);
    s = typeKeys(s, "ka", 0);
    s = dispatch(s, { type: "pause" }, 10000);
    expect(snapshot(s, 50000).elapsedMs).toBe(10000);
    s = dispatch(s, { type: "resume" }, 50000);
    expect(snapshot(s, 60000).elapsedMs).toBe(20000);
  });
  it("멈춘 동안의 키 입력은 무시한다", () => {
    let s = createSession(lines("かき"), base);
    s = dispatch(typeKeys(s, "ka", 0), { type: "pause" }, 1);
    s = typeKeys(s, "ki", 2);
    expect(s.input.committed).toEqual(["か"]);
  });
});

describe("검정 시간 종료·중단 시 치던 줄도 센다", () => {
  it("시간이 끝나면 현재 줄의 입력까지 집계한다", () => {
    let s = createSession(lines("あいうえお"), { ...base, mode: "test" });
    s = typeKeys(s, "aiu", 0);
    s = dispatch(s, { type: "tick" }, 300000);
    expect(s.finishedAt).toBe(300000);
    const r = summarize(s);
    expect(r.accuracy).toBe(100);
    expect(r.kpm).toBeCloseTo(3 / 5);
    expect(r.linesDone).toBe(0);
    expect(r.completed).toBe(false);
  });
});
