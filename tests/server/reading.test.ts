import { describe, expect, it } from "vitest";
import { parseLine, type Segment } from "../../src/core/text.ts";
import { alignReading, fillLine, kuromojiProvider } from "../../src/server/reading.ts";

const show = (segs: Segment[]) => segs.map((s) => (s.reading && s.reading !== s.surface ? `${s.surface}(${s.reading})` : s.surface)).join("");

describe("alignReading: 표면형과 읽기를 맞춰 한자 덩어리별 읽기를 구한다", () => {
  it("송장 가나를 기준으로 나눈다", () => {
    expect(alignReading("取り出す", "とりだす")).toEqual([
      { start: 0, end: 1, reading: "と" },
      { start: 2, end: 3, reading: "だ" },
    ]);
  });
  it("가타카나 표면형은 히라가나로 맞춘다", () => {
    expect(alignReading("カタカナ漢字", "かたかなかんじ")).toEqual([{ start: 4, end: 6, reading: "かんじ" }]);
  });
  it("맞지 않으면 null", () => {
    expect(alignReading("取り", "あいう")).toBeNull();
  });
});

describe("fillLine", () => {
  it("줄 읽기가 주어지면 그것으로 채운다", async () => {
    const segs = await fillLine(parseLine("取り出す箱"), { lineReading: "とりだすはこ" });
    expect(show(segs)).toBe("取(と)り出(だ)す箱(はこ)");
    expect(segs.find((s) => s.surface === "箱")).toMatchObject({ ruby: true, auto: true });
  });

  it("루비가 있는 부분은 건드리지 않고, 나머지 한자는 kuromoji로 채운다", async () => {
    const provider = await kuromojiProvider();
    const segs = await fillLine(parseLine("｜明日《あした》は良い天気です。"), { provider });
    expect(show(segs)).toBe("明日(あした)は良(よ)い天気(てんき)です。");
    expect(segs[0]).toEqual({ surface: "明日", reading: "あした", ruby: true });
  });

  it("줄 읽기가 맞지 않으면 kuromoji로 넘어간다", async () => {
    const provider = await kuromojiProvider();
    // 가나 기준점(は)이 읽기에 없으므로 정렬 실패 → kuromoji. (줄 전체가 한자면 어떤 읽기와도 맞아 검증할 수 없다)
    const segs = await fillLine(parseLine("今日は"), { lineReading: "ちがう", provider });
    expect(show(segs)).toBe("今日(きょう)は");
  });
});
