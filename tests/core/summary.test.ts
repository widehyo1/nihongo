import { describe, expect, it } from "vitest";
import { createSession, dispatch, type Session } from "../../src/core/session.ts";
import { summarize } from "../../src/core/summary.ts";
import { buildTarget, parseLine } from "../../src/core/text.ts";

const lines = (...xs: string[]) => xs.map((x) => buildTarget(parseLine(x)));
const opts = { linesPerPage: 5, mode: "free" as const, testMs: 300000 };
function typeKeys(s: Session, keys: string, now: number): Session {
  for (const k of keys) s = dispatch(s, { type: "key", key: k }, now);
  return s;
}

describe("summarize: 결과 요약", () => {
  it("字/분은 모든 단위를 맞힌 Segment의 표시 글자 수로 센다", () => {
    // 猫《ねこ》が: 猫(ね,こ) が. ねご が → 猫 틀림, が 맞음 → 1글자
    let s = createSession(lines("猫《ねこ》が"), opts);
    s = typeKeys(s, "negoga", 0);
    s = dispatch(s, { type: "enter" }, 60000);
    const r = summarize(s);
    expect(r.cpm).toBe(1);
    expect(r.completed).toBe(true);
    expect(r.linesDone).toBe(1);
  });

  it("오타는 틀린 단위가 속한 Segment의 표시 글자로 센다", () => {
    let s = createSession(lines("猫《ねこ》が", "かか"), opts);
    s = dispatch(typeKeys(s, "negoga", 0), { type: "enter" }, 0);
    s = dispatch(typeKeys(s, "kiki", 0), { type: "enter" }, 1000);
    expect(summarize(s).typos).toEqual({ 猫: 1, か: 2 });
  });

  it("중간에 그만두면 completed는 거짓이고, 친 줄까지만 센다", () => {
    let s = createSession(lines("あ", "い"), opts);
    s = dispatch(typeKeys(s, "a", 0), { type: "enter" }, 0);
    s = dispatch(s, { type: "abort" }, 30000);
    const r = summarize(s);
    expect(r.completed).toBe(false);
    expect(r.linesDone).toBe(1);
    expect(r.elapsedMs).toBe(30000);
  });
});
