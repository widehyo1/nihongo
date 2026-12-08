import { describe, expect, it } from "vitest";
import { createSession, dispatch, snapshot, type Session } from "../../src/core/session.ts";
import { buildTarget, parseLine } from "../../src/core/text.ts";

const lines = (...xs: string[]) => xs.map((x) => buildTarget(parseLine(x)));

function typeKeys(s: Session, keys: string, now: number): Session {
  for (const k of keys) s = dispatch(s, { type: "key", key: k }, now);
  return s;
}

describe("세션 (원본 01 §5.2~5.6)", () => {
  it("첫 키에서 타이머가 시작해서 대기 시간은 빠진다", () => {
    let s = createSession(lines("かき"), { linesPerPage: 5, mode: "free", testMs: 300000 });
    expect(snapshot(s, 1000).elapsedMs).toBe(0);
    s = typeKeys(s, "ka", 5000);
    expect(snapshot(s, 65000).elapsedMs).toBe(60000);
  });

  it("원문 길이를 채우기 전의 Enter는 무시, 채운 뒤에는 다음 줄", () => {
    let s = createSession(lines("か", "き"), { linesPerPage: 5, mode: "free", testMs: 300000 });
    s = dispatch(s, { type: "enter" }, 0);
    expect(s.lineIdx).toBe(0);
    s = typeKeys(s, "ka", 0);
    s = dispatch(s, { type: "enter" }, 100);
    expect(s.lineIdx).toBe(1);
  });

  it("줄을 넘길 때 남은 n은 ん으로 확정된다", () => {
    let s = createSession(lines("ほん", "あ"), { linesPerPage: 5, mode: "free", testMs: 300000 });
    s = typeKeys(s, "hon", 0);
    s = dispatch(s, { type: "enter" }, 10);
    expect(s.lineIdx).toBe(1);
    expect(s.done.correctUnits).toBe(2);
  });

  it("linesPerPage 줄을 마치면 쪽이 넘어가고, 마지막 줄을 마치면 끝난다", () => {
    let s = createSession(lines("あ", "い", "う"), { linesPerPage: 2, mode: "free", testMs: 300000 });
    expect(snapshot(s, 0).totalPages).toBe(2);
    s = dispatch(typeKeys(s, "a", 0), { type: "enter" }, 0);
    s = dispatch(typeKeys(s, "i", 0), { type: "enter" }, 0);
    expect(snapshot(s, 0).page).toBe(2);
    s = dispatch(typeKeys(s, "u", 0), { type: "enter" }, 3000);
    expect(s.finishedAt).toBe(3000);
  });

  it("검정 모드는 testMs가 지나면 끝난다", () => {
    let s = createSession(lines("あいうえお"), { linesPerPage: 5, mode: "test", testMs: 300000 });
    s = typeKeys(s, "a", 1000);
    s = dispatch(s, { type: "tick" }, 300999);
    expect(s.finishedAt).toBeNull();
    s = dispatch(s, { type: "tick" }, 301000);
    expect(s.finishedAt).toBe(301000);
    expect(snapshot(s, 400000).remainingMs).toBe(0);
  });

  it("Backspace는 조합 중 로마자부터, 없으면 확정 글자를 지운다", () => {
    let s = createSession(lines("かき"), { linesPerPage: 5, mode: "free", testMs: 300000 });
    s = typeKeys(s, "kak", 0);
    s = dispatch(s, { type: "backspace" }, 0);
    expect(s.input.pending).toBe("");
    s = dispatch(s, { type: "backspace" }, 0);
    expect(s.input.committed).toEqual([]);
  });

  it("목표 자리가 반각 문자면 키를 그대로 넣는다", () => {
    let s = createSession(lines("Aあ"), { linesPerPage: 5, mode: "free", testMs: 300000 });
    s = typeKeys(s, "Aa", 0);
    expect(s.input.committed).toEqual(["A", "あ"]);
  });

  it("지표: 틀린 키 하나가 정확도와 타수에 반영된다", () => {
    let s = createSession(lines("かきく"), { linesPerPage: 5, mode: "free", testMs: 300000 });
    s = typeKeys(s, "kakeku", 0);
    const snap = snapshot(s, 60000);
    expect(snap.states).toEqual([1, 2, 1]);
    expect(snap.accuracy).toBeCloseTo((2 / 3) * 100);
    expect(snap.kpm).toBe(4);
  });
});
