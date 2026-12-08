import { describe, expect, it } from "vitest";
import { buildTarget, parseDocument, parseLine } from "../../src/core/text.ts";

describe("parseLine 루비", () => {
  it("｜기호로 범위를 지정한 루비", () => {
    const segs = parseLine("｜吾輩《わがはい》は猫である");
    expect(segs[0]).toEqual({ surface: "吾輩", reading: "わがはい", ruby: true });
    expect(segs[1]).toEqual({ surface: "は", reading: "は", ruby: false });
    expect(segs[2]).toEqual({ surface: "猫", reading: "", ruby: false });
    expect(segs.map((s) => s.surface).join("")).toBe("吾輩は猫である");
  });

  it("｜ 없이 바로 앞 한자 덩어리에 붙는 루비", () => {
    const segs = parseLine("メロスは激怒《げきど》した");
    const ruby = segs.find((s) => s.ruby);
    expect(ruby).toEqual({ surface: "激怒", reading: "げきど", ruby: true });
    expect(segs.map((s) => s.surface).join("")).toBe("メロスは激怒した");
  });

  it("IME로 바로 치는 전각 ＜＞ 루비 (기본 표기)", () => {
    const segs = parseLine("邪智暴虐＜じゃちぼうぎゃく＞の王");
    expect(segs[0]).toEqual({ surface: "邪智暴虐", reading: "じゃちぼうぎゃく", ruby: true });
    expect(segs.map((s) => s.surface).join("")).toBe("邪智暴虐の王");
  });

  it("｜＜＞ 범위 지정과 반각 <> 루비", () => {
    expect(parseLine("｜此の＜この＞市")[0]).toEqual({ surface: "此の", reading: "この", ruby: true });
    expect(parseLine("此<こ>の")[0]).toEqual({ surface: "此", reading: "こ", ruby: true });
  });

  it("붙일 한자가 없거나 닫히지 않은 괄호는 글자 그대로", () => {
    expect(parseLine("あ＜い＞う").map((s) => s.surface).join("")).toBe("あ＜い＞う");
    expect(parseLine("A < B").map((s) => s.surface).join("")).toBe("A < B");
    expect(parseLine("漢＜かん").map((s) => s.surface).join("")).toBe("漢＜かん");
    expect(parseLine("漢＜＞字").map((s) => s.surface).join("")).toBe("漢＜＞字");
  });

  it("가타카나 글자의 읽기는 히라가나", () => {
    expect(parseLine("メ")[0]).toEqual({ surface: "メ", reading: "め", ruby: false });
  });

  it("아오조라문고 주석 ［＃…］은 지운다", () => {
    const segs = parseLine("走れ［＃「走れ」に傍点］メロス");
    expect(segs.map((s) => s.surface).join("")).toBe("走れメロス");
  });
});

describe("parseDocument", () => {
  it("줄 끝 통일, 앞뒤 공백·전각 공백 제거, 빈 줄 제거", () => {
    const doc = parseDocument("　一行目\r\n\r\n  二行目　\n", "fallback");
    expect(doc.title).toBe("fallback");
    expect(doc.lines.map((l) => l.segments.map((s) => s.surface).join(""))).toEqual(["一行目", "二行目"]);
  });

  it("첫 줄이 # 제목이면 제목으로 쓰고 연습에서 뺀다", () => {
    const doc = parseDocument("# 走れメロス\nメロスは激怒した。", "file");
    expect(doc.title).toBe("走れメロス");
    expect(doc.lines).toHaveLength(1);
  });
});

describe("buildTarget", () => {
  it("읽기를 가나 단위로 나누고 각 단위의 Segment 번호를 남긴다", () => {
    const t = buildTarget(parseLine("激怒《げきど》した。"));
    expect(t.units).toEqual(["げ", "き", "ど", "し", "た", "。"]);
    expect(t.segOf).toEqual([0, 0, 0, 1, 2, 3]);
  });

  it("전각 영숫자는 반각으로, 지원하지 않는 기호는 단위에서 뺀다", () => {
    const t = buildTarget(parseLine("ＡＢ１★あ"));
    expect(t.units).toEqual(["A", "B", "1", "あ"]);
    expect(t.segOf).toEqual([0, 1, 2, 4]);
  });

  it("읽기가 비어 있는 한자는 칠 단위가 없다", () => {
    expect(buildTarget(parseLine("猫")).units).toEqual([]);
  });
});

describe("반각 가타카나", () => {
  it("반각 탁점·반탁점은 앞 글자와 한 Segment가 된다(표시는 원문 그대로)", () => {
    const segs = parseLine("ｶﾞｯｺｳﾍﾟﾝ");
    expect(segs.map((s) => s.surface)).toEqual(["ｶﾞ", "ｯ", "ｺ", "ｳ", "ﾍﾟ", "ﾝ"]);
  });

  it("로마자 모드: 반각 가타카나도 히라가나 단위로 친다", () => {
    expect(buildTarget(parseLine("なんでｿﾝﾅこと")).units).toEqual(["な", "ん", "で", "そ", "ん", "な", "こ", "と"]);
    expect(buildTarget(parseLine("ｶﾞｯｺｳﾍﾟﾝｰ")).units).toEqual(["が", "っ", "こ", "う", "ぺ", "ん", "ー"]);
  });
});
