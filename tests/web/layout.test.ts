import { describe, expect, it } from "vitest";
import { parseLine, type Line } from "../../src/core/text.ts";
import { layoutLines, wrapLine } from "../../src/web/layout.ts";

// 글자마다 폭 1. 루비 읽기는 rubyScale(0.5)을 곱해 비교한다.
const measure = (s: string) => [...s].length;
const opts = (maxWidth: number) => ({ maxWidth, measure });
const text = (segsLines: { segments: { surface: string }[] }[]) =>
  segsLines.map((l) => l.segments.map((s) => s.surface).join(""));

describe("wrapLine: 폭 기준 글자 단위 줄 나누기 (원본 01 §4.4)", () => {
  it("폭을 넘으면 다음 줄로 나눈다", () => {
    expect(text(wrapLine(parseLine("あいうえおかきくけこ"), opts(4)))).toEqual(["あいうえ", "おかきく", "けこ"]);
  });

  it("나뉜 줄 머리의 공백(반각·전각)은 지운다", () => {
    expect(text(wrapLine(parseLine("あいう えお"), opts(3)))).toEqual(["あいう", "えお"]);
    expect(text(wrapLine(parseLine("あいう　えお"), opts(3)))).toEqual(["あいう", "えお"]);
  });

  it("줄 머리 금지 문자는 앞줄 끝에 붙인다(폭을 넘어도)", () => {
    expect(text(wrapLine(parseLine("あいう。」えお"), opts(3)))).toEqual(["あいう。」", "えお"]);
  });

  it("줄 끝 금지 문자(여는 괄호)는 다음 줄로 넘긴다", () => {
    expect(text(wrapLine(parseLine("あい「うえお」"), opts(3)))).toEqual(["あい", "「うえ", "お」"]);
  });

  it("루비 Segment는 쪼개지 않고, 폭은 본문과 루비 중 넓은 쪽으로 잰다", () => {
    // 吾輩: 본문 2, 루비 わがはい 4×0.5=2 → 폭 2
    const lines = wrapLine(parseLine("あ｜吾輩《わがはい》は"), opts(2));
    expect(text(lines)).toEqual(["あ", "吾輩", "は"]);
    // 루비가 더 길면 그 폭: 鬱 본문 1, 루비 ゆううつ 2 → "あ鬱"는 폭 3
    expect(text(wrapLine(parseLine("あ鬱《ゆううつ》い"), opts(3)))).toEqual(["あ鬱", "い"]);
  });

  it("폭보다 긴 Segment 하나는 그 줄에 혼자 놓는다", () => {
    expect(text(wrapLine(parseLine("｜長い名前《ながいなまえ》あ"), opts(2)))).toEqual(["長い名前", "あ"]);
  });
});

describe("layoutLines: 여러 원문 줄 → 화면 줄과 쪽", () => {
  it("화면 줄마다 원문 줄 번호를 남기고, 쪽 수를 센다", () => {
    const lines: Line[] = [{ segments: parseLine("あいうえお") }, { segments: parseLine("かき") }];
    const r = layoutLines(lines, { ...opts(3), linesPerPage: 2 });
    expect(text(r.lines)).toEqual(["あいう", "えお", "かき"]);
    expect(r.lines.map((l) => l.source)).toEqual([0, 0, 1]);
    expect(r.totalPages).toBe(2);
    expect(r.targets[0]!.units).toEqual(["あ", "い", "う"]);
  });
});
