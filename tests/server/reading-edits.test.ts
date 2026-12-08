import { describe, expect, it } from "vitest";
import { parseLine, type Line } from "../../src/core/text.ts";
import { type ReadingEdit, applyEdits, upsertEdit, validateReading } from "../../src/server/readingEdits.ts";

const base = (): Line[] => [{ segments: parseLine("八《はち》日《にち》は晴《は》れ") }];
const show = (l: Line) =>
  l.segments.map((s) => (s.ruby ? `${s.surface}(${s.reading}${s.user ? "*" : ""})` : s.surface)).join("");

describe("applyEdits", () => {
  it("편집이 없으면 각 Segment에 원래 위치(span)만 붙인다", () => {
    const out = applyEdits(base(), []);
    expect(show(out[0]!)).toBe("八(はち)日(にち)は晴(は)れ");
    expect(out[0]!.segments.map((s) => s.span)).toEqual([[0, 1], [1, 2], [2, 3], [3, 4], [4, 5]]);
  });

  it("범위를 합쳐 한 Segment로 읽기를 준다", () => {
    const out = applyEdits(base(), [{ line: 0, start: 0, end: 2, reading: "ようか" }]);
    expect(show(out[0]!)).toBe("八日(ようか*)は晴(は)れ");
    expect(out[0]!.segments[0]!.span).toEqual([0, 2]);
    expect(out[0]!.segments[1]!.span).toEqual([2, 3]);
  });

  it("범위를 벗어난 편집은 무시한다", () => {
    expect(show(applyEdits(base(), [{ line: 3, start: 0, end: 1, reading: "あ" }])[0]!)).toBe("八(はち)日(にち)は晴(は)れ");
  });
});

describe("upsertEdit", () => {
  it("겹치는 기존 편집은 새 편집으로 바꾼다", () => {
    let edits: ReadingEdit[] = [{ line: 0, start: 0, end: 1, reading: "や" }];
    edits = upsertEdit(edits, { line: 0, start: 0, end: 2, reading: "ようか" });
    expect(edits).toEqual([{ line: 0, start: 0, end: 2, reading: "ようか" }]);
  });
  it("reading이 null이면 겹치는 편집을 지운다(원래대로)", () => {
    const edits = upsertEdit([{ line: 0, start: 0, end: 2, reading: "ようか" }], { line: 0, start: 1, end: 2, reading: null });
    expect(edits).toEqual([]);
  });
  it("다른 줄의 편집은 건드리지 않는다", () => {
    const edits = upsertEdit([{ line: 1, start: 0, end: 1, reading: "あ" }], { line: 0, start: 0, end: 1, reading: "い" });
    expect(edits).toHaveLength(2);
  });
});

describe("validateReading", () => {
  it("가나와 장음만 받고 히라가나로 바꾼다", () => {
    expect(validateReading("ヨウカ")).toBe("ようか");
    expect(validateReading(" こーひー ")).toBe("こーひー");
    expect(() => validateReading("abc")).toThrow();
    expect(() => validateReading("")).toThrow();
    expect(() => validateReading("漢")).toThrow();
  });
});
