import { describe, expect, it } from "vitest";
import { isLineEndForbidden, isLineStartForbidden } from "../../src/core/kinsoku.ts";

describe("금칙 문자", () => {
  it("줄 머리 금지: 구두점, 닫는 괄호, 작은 가나, 장음", () => {
    for (const ch of [..."、。，．」』）】・ー！？ゃっャッ々…"]) expect(isLineStartForbidden(ch)).toBe(true);
    expect(isLineStartForbidden("あ")).toBe(false);
    expect(isLineStartForbidden("「")).toBe(false);
  });
  it("줄 끝 금지: 여는 괄호", () => {
    for (const ch of [..."「『（【〔〈《(["]) expect(isLineEndForbidden(ch)).toBe(true);
    expect(isLineEndForbidden("」")).toBe(false);
  });
});
