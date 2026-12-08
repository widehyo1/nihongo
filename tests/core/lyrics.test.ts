import { describe, expect, it } from "vitest";
import {
  convertParenReadings,
  expandRepeatMarks,
  findParenReadings,
  prepareLyrics,
  tidyBlankLines,
  withTitle,
} from "../../src/core/lyrics.ts";
import { parseLine } from "../../src/core/text.ts";

describe("findParenReadings", () => {
  it("전각·반각 괄호, 한자 + 가나일 때만", () => {
    const pts = findParenReadings("磊々落々（らいらいらくらく）反戦国家\n浮世の随(まにま)に\n常世之闇（とこよのやみ）");
    expect(pts).toEqual([
      { line: 0, col: 4, length: 10, base: "磊々落々", reading: "らいらいらくらく" },
      { line: 1, col: 4, length: 5, base: "随", reading: "まにま" },
      { line: 2, col: 4, length: 8, base: "常世之闇", reading: "とこよのやみ" },
    ]);
  });

  it("괄호 앞이 한자가 아니거나 안이 가나가 아니면 그대로", () => {
    expect(findParenReadings("ラララ（らら）")).toEqual([]);
    expect(findParenReadings("千本桜（Senbonzakura）")).toEqual([]);
    expect(findParenReadings("愛（あい）は（×2）")).toHaveLength(1);
    expect(findParenReadings("宴（うたげ")).toEqual([]);
    expect(findParenReadings("宴（）")).toEqual([]);
  });

  it("가타카나 읽기와 장음", () => {
    expect(findParenReadings("運命（サダメ）")[0]?.reading).toBe("サダメ");
    expect(findParenReadings("未来（みらー）")[0]?.reading).toBe("みらー");
  });

  it("서로게이트 쌍 한자도 덩어리에 넣는다", () => {
    expect(findParenReadings("𠮷野（よしの）")[0]?.base).toBe("𠮷野");
  });
});

describe("convertParenReadings", () => {
  it("＜＞로 바꾸고 text.ts가 루비로 읽는다", () => {
    const out = convertParenReadings("青藍（せいらん）の空\r\n花魁(おいらん)道中");
    expect(out).toBe("青藍＜せいらん＞の空\n花魁＜おいらん＞道中");
    const segs = parseLine(out.split("\n")[0]!);
    expect(segs[0]).toMatchObject({ surface: "青藍", reading: "せいらん", ruby: true });
  });

  it("끈 줄은 그대로 둔다", () => {
    expect(convertParenReadings("愛（あい）\n恋（こい）", [1])).toBe("愛＜あい＞\n恋（こい）");
  });
});

describe("tidyBlankLines", () => {
  it("줄 끝 공백, 이어진 빈 줄, 앞뒤 빈 줄", () => {
    expect(tidyBlankLines("\n\n一 \n二　\n\n\n \n三\n\n")).toBe("一\n二\n\n三");
  });
});

describe("expandRepeatMarks", () => {
  it("줄 끝 ×N을 펼친다", () => {
    expect(expandRepeatMarks("ラララ ×2\n歌え（×３）\n×2")).toBe("ラララ\nラララ\n歌え\n歌え\n歌え\n×2");
  });
});

describe("withTitle", () => {
  it("제목 줄을 붙이고 있던 제목은 바꾼다", () => {
    expect(withTitle("本文", "千本桜", "黒うさP")).toBe("# 千本桜 / 黒うさP\n本文");
    expect(withTitle("\n# 옛 제목\n\n本文", "千本桜")).toBe("# 千本桜\n本文");
  });
});

describe("prepareLyrics", () => {
  it("변환 → 빈 줄 정리 → 제목, 지점은 원문 줄 번호", () => {
    const raw = "大胆不敵 \n磊々落々（らいらいらくらく）\n\n\n青藍（せいらん）の空";
    const r = prepareLyrics(raw, { title: "千本桜", producer: "黒うさP", rubyOffLines: [4] });
    expect(r.points.map((p) => p.line)).toEqual([1, 4]);
    expect(r.text).toBe("# 千本桜 / 黒うさP\n大胆不敵\n磊々落々＜らいらいらくらく＞\n\n青藍（せいらん）の空\n");
  });

  it("noRuby·tidyBlank 끄기", () => {
    const r = prepareLyrics("愛（あい）\n\n\n", { noRuby: true, tidyBlank: false });
    expect(r.text).toBe("愛（あい）\n\n\n\n");
    expect(r.points).toHaveLength(1);
  });
});
