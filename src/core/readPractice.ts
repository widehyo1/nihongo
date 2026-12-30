/**
 * 문맥 기반 한자 독음 연습 순수 로직 (08-reading-practice-design.md).
 * DOM·서버 의존성 없이 후리가나 표시 정책, 자기 평가 기록, 취약 단어 후보 집계를 처리한다.
 */
import { toHiragana } from "./kana.ts";
import { makeKey, parseKey } from "./srs.ts";
import { type Segment, isKanji } from "./text.ts";

export const READING_WEAK_TAG = "reading-weak";

export type FuriganaMode = "hidden" | "selected" | "all";

export const READING_RATINGS = [
  "instant",
  "hesitated",
  "recognized_by_reading",
  "unknown_word",
  "bad_reading",
] as const;

export type ReadingRating = (typeof READING_RATINGS)[number];

export const RATING_LABEL: Readonly<Record<ReadingRating, string>> = {
  instant: "즉시 읽음",
  hesitated: "고민 후 읽음",
  recognized_by_reading: "독음을 보니 아는 단어",
  unknown_word: "독음을 봐도 모르는 단어",
  bad_reading: "독음 오류·미확정",
};

export type ReadingSelection = {
  line: number;
  from: number;
  to: number;
};

export type ReadingEvalRecord = {
  line: number;
  from: number;
  to: number;
  surface: string;
  contextReading: string;
  basic?: string;
  basicReading?: string;
  cardKey?: string;
  rating: ReadingRating;
  furiganaMode: FuriganaMode;
  furiganaShown: boolean;
  at: string;
};

export type ReadPracticeSummary = {
  /** bad_reading 제외한 평가 수 */
  evaluatedCount: number;
  counts: Record<ReadingRating, number>;
  /** 후리가나 미노출 상태에서 즉시 읽은 비율 (0~100) */
  instantRate: number;
  /** 독음을 보고 의미를 알아본 단어 수 */
  recognizedByReadingCount: number;
};

export type WeakCandidate = {
  groupKey: string;
  cardKey?: string;
  surface: string;
  contextReading: string;
  basic: string;
  basicReading: string;
  priority: "high" | "normal";
  rating: "recognized_by_reading" | "hesitated";
  occurrences: { line: number; from: number; to: number; surface: string; contextReading: string }[];
  needsConfirmation: boolean;
};

export function hasKanji(s: string): boolean {
  for (const ch of s) if (isKanji(ch)) return true;
  return false;
}

export function isSegmentUnread(seg: Segment): boolean {
  return seg.reading === "" && hasKanji(seg.surface);
}

/**
 * 후리가나 표시 정책:
 * - hidden: 전체 숨김(어떤 Segment에도 <rt>를 노출하지 않는다)
 * - selected: 선택 범위만 표시
 * - all: 전체 표시
 */
export function shouldShowRuby(
  mode: FuriganaMode,
  line: number,
  segIdx: number,
  sel: ReadingSelection | null,
): boolean {
  if (mode === "all") return true;
  if (mode === "hidden") return false;
  return sel !== null && sel.line === line && segIdx >= sel.from && segIdx <= sel.to;
}

/** 선택 범위(from..to, 양끝 포함)의 표기·문맥 독음·미확정 여부를 합친다. */
export function selectedRangeInfo(
  segments: readonly Segment[],
  from: number,
  to: number,
): { surface: string; reading: string; hasUnread: boolean } {
  const a = Math.max(0, Math.min(from, to));
  const b = Math.min(segments.length - 1, Math.max(from, to));
  let surface = "";
  let reading = "";
  let hasUnread = false;
  for (let i = a; i <= b; i++) {
    const seg = segments[i]!;
    surface += seg.surface;
    if (isSegmentUnread(seg)) {
      hasUnread = true;
    } else {
      reading += seg.reading || toHiragana(seg.surface);
    }
  }
  return { surface, reading: toHiragana(reading), hasUnread };
}

/** 기본형·읽기로 유효한 read:<기본형>|<읽기> 카드 키를 만든다. 유효하지 않으면 undefined. */
export function tryBuildReadCardKey(basic: string | undefined, reading: string | undefined): string | undefined {
  if (!basic || !reading) return undefined;
  const b = basic.trim();
  const r = toHiragana(reading.trim());
  if (!b || !r) return undefined;
  const key = makeKey("read", b, r);
  return parseKey(key) ? key : undefined;
}

/** 같은 위치(line, from, to)의 평가는 덮어쓰고, 새 위치는 덧붙인다. */
export function upsertEvaluation(
  records: readonly ReadingEvalRecord[],
  next: ReadingEvalRecord,
): ReadingEvalRecord[] {
  const idx = records.findIndex((r) => r.line === next.line && r.from === next.from && r.to === next.to);
  if (idx < 0) return [...records, next];
  const out = [...records];
  out[idx] = next;
  return out;
}

/** 세션 평가 요약. bad_reading은 평가 수에서 제외하고, 후리가나를 본 상태의 instant는 즉시 읽음 비율에 넣지 않는다. */
export function summarizeEvaluations(records: readonly ReadingEvalRecord[]): ReadPracticeSummary {
  const counts: Record<ReadingRating, number> = {
    instant: 0,
    hesitated: 0,
    recognized_by_reading: 0,
    unknown_word: 0,
    bad_reading: 0,
  };
  let unassistedInstant = 0;
  for (const r of records) {
    counts[r.rating]++;
    if (r.rating === "instant" && !r.furiganaShown) unassistedInstant++;
  }
  const evaluatedCount = records.length - counts.bad_reading;
  const instantRate = evaluatedCount > 0 ? Math.round((unassistedInstant / evaluatedCount) * 1000) / 10 : 0;
  return {
    evaluatedCount,
    counts,
    instantRate,
    recognizedByReadingCount: counts.recognized_by_reading,
  };
}

/**
 * 독음 복습 후보(recognized_by_reading, hesitated)를 중복 없이 모은다.
 * 동일 카드 키(또는 표기|독음)는 하나로 합치고, recognized_by_reading이 하나라도 있으면 최우선(high)으로 올린다.
 */
export function collectWeakCandidates(records: readonly ReadingEvalRecord[]): WeakCandidate[] {
  const byKey = new Map<string, WeakCandidate>();
  for (const r of records) {
    if (r.rating !== "recognized_by_reading" && r.rating !== "hesitated") continue;
    const validKey = r.cardKey && parseKey(r.cardKey) ? r.cardKey : tryBuildReadCardKey(r.basic, r.basicReading);
    const groupKey = validKey ?? `raw:${r.surface}|${r.contextReading}`;
    const occ = {
      line: r.line,
      from: r.from,
      to: r.to,
      surface: r.surface,
      contextReading: r.contextReading,
    };
    const existing = byKey.get(groupKey);
    if (existing) {
      existing.occurrences.push(occ);
      if (r.rating === "recognized_by_reading") {
        existing.priority = "high";
        existing.rating = "recognized_by_reading";
      }
      continue;
    }
    const basic = (r.basic ?? r.surface).trim();
    const basicReading = toHiragana((r.basicReading ?? r.contextReading).trim());
    byKey.set(groupKey, {
      groupKey,
      cardKey: validKey,
      surface: r.surface,
      contextReading: r.contextReading,
      basic,
      basicReading,
      priority: r.rating === "recognized_by_reading" ? "high" : "normal",
      rating: r.rating,
      occurrences: [occ],
      needsConfirmation: !validKey,
    });
  }
  return [...byKey.values()].sort((a, b) => (a.priority === b.priority ? 0 : a.priority === "high" ? -1 : 1));
}

export function collectUnknownWords(records: readonly ReadingEvalRecord[]): ReadingEvalRecord[] {
  const seen = new Set<string>();
  const out: ReadingEvalRecord[] = [];
  for (const r of records) {
    if (r.rating !== "unknown_word") continue;
    const k = r.cardKey ?? `${r.surface}|${r.contextReading}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
  }
  return out;
}

export function collectBadReadings(records: readonly ReadingEvalRecord[]): ReadingEvalRecord[] {
  return records.filter((r) => r.rating === "bad_reading");
}
