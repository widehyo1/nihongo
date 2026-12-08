import { describe, expect, it } from "vitest";
import {
  type QuizData, type QuizKanji, buildQuestion, buildQuestions, hunumDistractors, isStudyWord, kanjiHints, seededRng, shuffle,
} from "../../src/core/quiz.ts";
import { newCard } from "../../src/core/srs.ts";

const T0 = new Date("2026-12-08T00:00:00.000Z");
const K = (char: string, hunum: string[], kanken: number | null, grade: number | null = null): QuizKanji => ({ char, hunum, on: [], kun: [], kanken, grade });
const KANJI: QuizKanji[] = [
  K("価", ["값 가"], 6, 5),
  K("格", ["격식 격"], 6, 5),
  K("確", ["굳을 확"], 6, 5),
  K("限", ["한할 한"], 6, 5),
  K("家", ["집 가"], 9, 2), // 같은 대표음 '가'는 괜찮지만 정답과 같은 훈음 문자열은 아니다
  K("見", ["볼 견", "뵈올 현"], 10, 1),
  K("騒", ["떠들 소"], 4, 7),
];
const data: QuizData = {
  kanji: new Map(KANJI.map((k) => [k.char, k])),
  meanings: new Map([["価格|かかく", "price"], ["天気|てんき", "weather"], ["家族|かぞく", "family"], ["見物|けんぶつ", "sightseeing"]]),
};

describe("quiz: 카드 → 문제 (05 §3.1)", () => {
  it("read: 앞면 단어, 답 읽기, 글자별 훈음", () => {
    const q = buildQuestion(newCard("read:価格|かかく", T0), data, seededRng(1))!;
    expect(q).toMatchObject({ kind: "read", prompt: "価格", answer: "かかく", stored: true });
    expect(q.kanji.map((k) => `${k.char} ${k.hunum}`)).toEqual(["価 값 가", "格 격식 격"]);
    expect(q.choices).toBeUndefined();
  });

  it("write: 앞면 읽기와 뜻, 답 표기", () => {
    const q = buildQuestion(newCard("write:価格|かかく", T0), data, seededRng(1))!;
    expect(q).toMatchObject({ kind: "write", prompt: "かかく", sub: "price", answer: "価格" });
  });

  it("hunum: 네 지문, 오답은 같은 급수 먼저, 정답 위치가 맞다", () => {
    const q = buildQuestion(newCard("hunum:価", T0), data, seededRng(7))!;
    expect(q.choices).toHaveLength(4);
    expect(q.choices![q.answerIndex!]).toBe("값 가");
    expect(q.answer).toBe("값 가");
    const wrong = q.choices!.filter((c) => c !== "값 가").sort();
    expect(wrong).toEqual(["격식 격", "굳을 확", "한할 한"].sort());
  });

  it("hunum: 훈음이 여럿이면 · 로 잇는다", () => {
    const q = buildQuestion(newCard("hunum:見", T0), data, seededRng(3))!;
    expect(q.answer).toBe("볼 견 · 뵈올 현");
    expect(new Set(q.choices).size).toBe(4);
  });

  it("meaning: 지문 풀이 없으면 다른 단어 뜻으로", () => {
    const q = buildQuestion(newCard("meaning:価格|かかく", T0), data, seededRng(2))!;
    expect(q).toMatchObject({ kind: "meaning", prompt: "価格", sub: "かかく", answer: "price" });
    expect(q.choices!.sort()).toEqual(["family", "price", "sightseeing", "weather"]);
    const q2 = buildQuestion(newCard("meaning:価格|かかく", T0), { ...data, meaningPool: ["value", "price", "cost"] }, seededRng(2))!;
    expect(q2.choices!.sort()).toEqual(["cost", "price", "value"]);
  });

  it("만들 수 없는 카드는 null, buildQuestions에서 빠진다", () => {
    expect(buildQuestion(newCard("hunum:無", T0), data, seededRng(1))).toBeNull(); // 표에 없음
    expect(buildQuestion(newCard("meaning:無料|むりょう", T0), data, seededRng(1))).toBeNull(); // 뜻 없음
    const qs = buildQuestions(
      [{ card: newCard("hunum:無", T0) }, { card: newCard("read:無料|むりょう", T0), stored: false, tags: ["text:a.txt"] }],
      data,
      seededRng(1),
    );
    expect(qs.map((q) => [q.key, q.stored, q.tags])).toEqual([["read:無料|むりょう", false, ["text:a.txt"]]]);
  });

  it("같은 시드면 같은 지문 순서", () => {
    const a = buildQuestion(newCard("hunum:価", T0), data, seededRng(42))!;
    const b = buildQuestion(newCard("hunum:価", T0), data, seededRng(42))!;
    expect(a.choices).toEqual(b.choices);
    expect(shuffle([1, 2, 3, 4, 5], seededRng(9)).sort()).toEqual([1, 2, 3, 4, 5]);
  });
});

describe("quiz 도우미", () => {
  it("hunumDistractors: 같은 급수가 모자라면 가까운 급수", () => {
    const wrong = hunumDistractors(K("騒", ["떠들 소"], 4, 7), KANJI, seededRng(5));
    expect(wrong).toHaveLength(3);
    expect(wrong).not.toContain("떠들 소");
    // 4급과 가장 가까운 것은 6급 글자들
    expect(wrong.every((w) => ["값 가", "격식 격", "굳을 확", "한할 한"].includes(w))).toBe(true);
  });

  it("kanjiHints: 같은 글자는 한 번, 표에 없는 글자는 뺀다", () => {
    expect(kanjiHints("価価無", data).map((k) => k.char)).toEqual(["価"]);
  });

  it("isStudyWord: 한자가 있고 표 밖 글자가 없어야", () => {
    expect(isStudyWord("価格", data.kanji)).toBe(true);
    expect(isStudyWord("価値", data.kanji)).toBe(false);
    expect(isStudyWord("かかく", data.kanji)).toBe(false);
    expect(isStudyWord("価値", new Map())).toBe(true); // 표가 없으면 한자만 본다
  });
});
