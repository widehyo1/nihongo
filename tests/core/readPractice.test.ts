import { describe, expect, it } from "vitest";
import {
  type ReadingEvalRecord,
  collectBadReadings,
  collectUnknownWords,
  collectWeakCandidates,
  selectedRangeInfo,
  shouldShowRuby,
  summarizeEvaluations,
  tryBuildReadCardKey,
  upsertEvaluation,
} from "../../src/core/readPractice.ts";
import { parseLine } from "../../src/core/text.ts";

describe("readPractice core", () => {
  it("후리가나 표시 정책: hidden은 미노출, selected는 선택 범위만, all은 전체 노출", () => {
    const sel = { line: 1, from: 2, to: 3 };
    expect(shouldShowRuby("hidden", 1, 2, sel)).toBe(false);
    expect(shouldShowRuby("selected", 1, 1, sel)).toBe(false);
    expect(shouldShowRuby("selected", 1, 2, sel)).toBe(true);
    expect(shouldShowRuby("selected", 1, 3, sel)).toBe(true);
    expect(shouldShowRuby("selected", 0, 2, sel)).toBe(false);
    expect(shouldShowRuby("all", 0, 0, null)).toBe(true);
  });

  it("선택 범위 합치기와 미확정 한자 감지를 처리한다", () => {
    const segs = parseLine("彼女は黙《だま》って頷いた。");
    // 彼(미확정) 女(미확정) は 黙(だま) っ て 頷(미확정) い た 。
    const unread = selectedRangeInfo(segs, 0, 1);
    expect(unread.surface).toBe("彼女");
    expect(unread.hasUnread).toBe(true);

    const known = selectedRangeInfo(segs, 3, 5);
    expect(known.surface).toBe("黙って");
    expect(known.reading).toBe("だまって");
    expect(known.hasUnread).toBe(false);
  });

  it("평가 요약: bad_reading은 평가 수에서 제외하고, 후리가나를 본 instant는 즉시 읽음 비율에 넣지 않는다", () => {
    const base: Omit<ReadingEvalRecord, "line" | "rating" | "furiganaShown" | "furiganaMode"> = {
      from: 0,
      to: 0,
      surface: "激怒",
      contextReading: "げきど",
      at: "2026-12-31T00:00:00.000Z",
    };
    const records: ReadingEvalRecord[] = [
      { ...base, line: 0, rating: "instant", furiganaMode: "hidden", furiganaShown: false },
      { ...base, line: 1, rating: "instant", furiganaMode: "all", furiganaShown: true },
      { ...base, line: 2, rating: "recognized_by_reading", furiganaMode: "selected", furiganaShown: true },
      { ...base, line: 3, rating: "unknown_word", furiganaMode: "selected", furiganaShown: true },
      { ...base, line: 4, rating: "bad_reading", furiganaMode: "selected", furiganaShown: true },
    ];
    const sum = summarizeEvaluations(records);
    expect(sum.evaluatedCount).toBe(4);
    expect(sum.counts.bad_reading).toBe(1);
    expect(sum.instantRate).toBe(25); // 1 / 4 = 25%
    expect(sum.recognizedByReadingCount).toBe(1);
  });

  it("취약 후보는 동일 카드 키를 병합하고 recognized_by_reading을 최우선으로 정렬한다", () => {
    const records: ReadingEvalRecord[] = [
      {
        line: 0,
        from: 0,
        to: 0,
        surface: "激怒",
        contextReading: "げきど",
        basic: "激怒",
        basicReading: "げきど",
        cardKey: tryBuildReadCardKey("激怒", "げきど"),
        rating: "hesitated",
        furiganaMode: "selected",
        furiganaShown: true,
        at: "2026-12-31T00:00:00.000Z",
      },
      {
        line: 1,
        from: 2,
        to: 4,
        surface: "頷いた",
        contextReading: "うなずいた",
        basic: "頷く",
        basicReading: "うなずく",
        cardKey: tryBuildReadCardKey("頷く", "うなずく"),
        rating: "recognized_by_reading",
        furiganaMode: "selected",
        furiganaShown: true,
        at: "2026-12-31T00:00:01.000Z",
      },
      {
        line: 3,
        from: 1,
        to: 2,
        surface: "頷く",
        contextReading: "うなずく",
        basic: "頷く",
        basicReading: "うなずく",
        cardKey: tryBuildReadCardKey("頷く", "うなずく"),
        rating: "hesitated",
        furiganaMode: "selected",
        furiganaShown: true,
        at: "2026-12-31T00:00:02.000Z",
      },
      {
        line: 4,
        from: 0,
        to: 0,
        surface: "曖昧",
        contextReading: "",
        rating: "hesitated",
        furiganaMode: "selected",
        furiganaShown: false,
        at: "2026-12-31T00:00:03.000Z",
      },
    ];
    const weak = collectWeakCandidates(records);
    expect(weak).toHaveLength(3);
    expect(weak[0]!.cardKey).toBe("read:頷く|うなずく");
    expect(weak[0]!.priority).toBe("high");
    expect(weak[0]!.occurrences).toHaveLength(2);
    expect(weak[1]!.cardKey).toBe("read:激怒|げきど");
    expect(weak[1]!.priority).toBe("normal");
    expect(weak[2]!.cardKey).toBeUndefined();
    expect(weak[2]!.needsConfirmation).toBe(true);
  });

  it("같은 위치 재평가는 덮어쓰고 unknown/bad 목록을 분리한다", () => {
    const r1: ReadingEvalRecord = {
      line: 0,
      from: 1,
      to: 1,
      surface: "未知",
      contextReading: "みち",
      rating: "unknown_word",
      furiganaMode: "selected",
      furiganaShown: true,
      at: "2026-12-31T00:00:00.000Z",
    };
    const r2: ReadingEvalRecord = { ...r1, rating: "bad_reading" };
    const merged = upsertEvaluation([r1], r2);
    expect(merged).toHaveLength(1);
    expect(collectUnknownWords(merged)).toHaveLength(0);
    expect(collectBadReadings(merged)).toHaveLength(1);
  });
});
