import { describe, expect, it } from "vitest";
import { isSmallKana, toHiragana } from "../../src/core/kana.ts";

describe("toHiragana", () => {
  it("가타카나를 히라가나로 바꾸고 장음·기호는 그대로 둔다", () => {
    expect(toHiragana("メロスはヴァイオリン")).toBe("めろすはゔぁいおりん");
    expect(toHiragana("コーヒー、。")).toBe("こーひー、。");
  });
});

describe("isSmallKana", () => {
  it("요음·작은 모음은 참, っ는 거짓(별도 규칙)", () => {
    for (const k of "ゃゅょぁぃぅぇぉゎ") expect(isSmallKana(k)).toBe(true);
    expect(isSmallKana("っ")).toBe(false);
    expect(isSmallKana("や")).toBe(false);
  });
});
