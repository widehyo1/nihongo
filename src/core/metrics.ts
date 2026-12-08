/**
 * 지표 (원본 01 §5.5, docs/03 §5.2).
 *   정확도 = 맞은 단위 / 친 단위 × 100
 *   타/분  = 맞은 단위의 키 수 × 60000 / 경과 ms
 */
import { isSmallKana } from "./kana.ts";
import { DEFAULT_PUNCT, firstKeyOf, minSpelling } from "./romaji.ts";

export type LineTally = { correctUnits: number; typedUnits: number; correctStrokes: number };

export const ZERO_TALLY: LineTally = { correctUnits: 0, typedUnits: 0, correctStrokes: 0 };

export function addTally(a: LineTally, b: LineTally): LineTally {
  return {
    correctUnits: a.correctUnits + b.correctUnits,
    typedUnits: a.typedUnits + b.typedUnits,
    correctStrokes: a.correctStrokes + b.correctStrokes,
  };
}

export function accuracy(correct: number, typed: number): number {
  return typed === 0 ? 0 : (correct / typed) * 100;
}

export function perMinute(count: number, elapsedMs: number): number {
  return elapsedMs <= 0 ? 0 : (count * 60000) / elapsedMs;
}

/**
 * 각 단위의 키 수: 그 가나를 가장 짧은 로마자 표기로 쳤을 때의 길이.
 * 실제로 친 키 수가 아니라서 표기 방식(shi/si)에 따라 점수가 달라지지 않는다.
 *  - 요음 쌍(しゃ 등)은 쌍의 최소 길이 p를 앞 글자 p-1, 작은 글자 1로 나눈다.
 *  - っ는 다음 가나가 자음으로 시작하면 1(자음 겹치기), 아니면 xtu의 3.
 *  - ん은 다음 가나의 첫 키가 모음·y·n이면 2(nn), 아니면 1. 줄 끝이면 1(Enter로 확정).
 *  - 그 밖(기호, 반각 문자)은 1.
 */
export function unitStrokes(units: readonly string[], punct = DEFAULT_PUNCT): number[] {
  const out: number[] = new Array(units.length).fill(1);
  for (let i = 0; i < units.length; i++) {
    const u = units[i]!;
    const next = units[i + 1];
    if (next !== undefined && isSmallKana(next)) {
      const pair = minSpelling(u + next, punct);
      if (pair !== undefined) {
        out[i] = pair - 1;
        out[i + 1] = 1;
        i++;
        continue;
      }
    }
    if (u === "っ") {
      const k = next === undefined ? undefined : firstKeyOf(next, punct);
      out[i] = k !== undefined && /[bcdfghjklmpqrstvwxyz]/.test(k) ? 1 : 3;
      continue;
    }
    if (u === "ん") {
      const k = next === undefined ? undefined : firstKeyOf(next, punct);
      out[i] = k !== undefined && /[aiueoyn]/.test(k) ? 2 : 1;
      continue;
    }
    out[i] = minSpelling(u, punct) ?? 1;
  }
  return out;
}
