import { describe, expect, it } from "vitest";
import { createSession, dispatch, snapshot } from "../../src/core/session.ts";
import { buildTargetIme, parseLine } from "../../src/core/text.ts";

describe("buildTargetIme: 모드 A 목표는 표시 글자", () => {
  it("한자·가나·가타카나를 그대로 단위로 쓰고 공백은 뺀다", () => {
    const t = buildTargetIme(parseLine("今日《きょう》は　メロス。"));
    expect(t.units).toEqual(["今", "日", "は", "メ", "ロ", "ス", "。"]);
    expect(t.segOf).toEqual([0, 0, 1, 3, 4, 5, 6]);
  });

  it("전각 영숫자는 반각으로 정규화한다", () => {
    expect(buildTargetIme(parseLine("ＡＢ１")).units).toEqual(["A", "B", "1"]);
  });

  it("키 수는 Segment 읽기의 최소 로마자 타수를 글자에 나눠 준다", () => {
    // 今日: きょう = kyo(3)+u(1) = 4 → 今 2, 日 2 / は = 2
    const t = buildTargetIme(parseLine("今日《きょう》は"));
    expect(t.strokes).toEqual([2, 2, 2]);
  });
});

describe("IME 모드 세션", () => {
  const opts = { linesPerPage: 5, mode: "free" as const, testMs: 300000, inputMode: "ime" as const };

  it("확정 문자열을 글자 단위로 받아 판정한다", () => {
    let s = createSession([buildTargetIme(parseLine("今日《きょう》は"))], opts);
    s = dispatch(s, { type: "commit", text: "今日" }, 0);
    s = dispatch(s, { type: "commit", text: "わ" }, 0);
    expect(snapshot(s, 1000).states).toEqual([1, 1, 2]);
  });

  it("전각으로 확정해도 반각 목표와 맞는다", () => {
    let s = createSession([buildTargetIme(parseLine("A1"))], opts);
    s = dispatch(s, { type: "commit", text: "Ａ１" }, 0);
    expect(snapshot(s, 1000).states).toEqual([1, 1]);
  });

  it("첫 확정에서 타이머가 시작하고, 타/분은 목표 키 수로 센다", () => {
    let s = createSession([buildTargetIme(parseLine("今日《きょう》は"))], opts);
    s = dispatch(s, { type: "commit", text: "今日は" }, 1000);
    const snap = snapshot(s, 61000);
    expect(snap.elapsedMs).toBe(60000);
    expect(snap.kpm).toBe(6);
  });

  it("IME 모드에서는 key 이벤트(로마자)를 무시한다", () => {
    let s = createSession([buildTargetIme(parseLine("か"))], opts);
    s = dispatch(s, { type: "key", key: "k" }, 0);
    expect(s.input).toEqual({ committed: [], pending: "" });
  });

  it("공백(반각·전각)은 쳐도 무시하고 안 쳐도 정답으로 판정한다", () => {
    let s = createSession([buildTargetIme(parseLine("Hello world テスト　テスト"))], opts);
    s = dispatch(s, { type: "commit", text: " " }, 100);
    expect(s.startedAt).toBeNull();
    s = dispatch(s, { type: "commit", text: "Hello" }, 200);
    s = dispatch(s, { type: "commit", text: " " }, 250);
    s = dispatch(s, { type: "commit", text: "world" }, 300);
    s = dispatch(s, { type: "commit", text: "　" }, 350);
    s = dispatch(s, { type: "commit", text: "テスト テスト" }, 400);
    expect(s.startedAt).toBe(200);
    expect(snapshot(s, 1000).states.every((v) => v === 1)).toBe(true);
    expect(snapshot(s, 1000).accuracy).toBe(100);
  });
});

describe("IME 모드 반각 가타카나", () => {
  it("목표는 전각으로 맞추고 탁점은 합친다", () => {
    expect(buildTargetIme(parseLine("ｿﾝﾅｶﾞ")).units).toEqual(["ソ", "ン", "ナ", "ガ"]);
  });

  it("반각으로 확정해 쳐도(ｶﾞ 두 글자) 한 글자로 판정한다", () => {
    const opts = { linesPerPage: 5, mode: "free" as const, testMs: 300000, inputMode: "ime" as const };
    let s = createSession([buildTargetIme(parseLine("ｶﾞﾝ"))], opts);
    s = dispatch(s, { type: "commit", text: "ｶﾞﾝ" }, 0);
    expect(s.input.committed).toEqual(["ガ", "ン"]);
  });
});

