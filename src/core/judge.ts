/**
 * 한 줄 판정 (원본 01 §5.3 FUN_00424420/FUN_00423af0, docs/03 §5.2).
 *
 * - 같은 위치끼리만 비교한다. 다시 맞추지 않는다.
 * - 상태: 0 미입력·조합 중(맞는 앞부분), 1 맞음, 2 틀림.
 * - 조합 중인 pending이 목표의 앞부분이면 맞은 단위로 세고, 키 수는 친 만큼만 준다(원본의 부분 점수).
 */
import { type LineTally, unitStrokes } from "./metrics.ts";
import { DEFAULT_PUNCT, pendingCompatible } from "./romaji.ts";

export type UnitState = 0 | 1 | 2;

export type LineJudgement = { states: UnitState[]; tally: LineTally };

export function judgeLine(
  units: readonly string[],
  typed: readonly string[],
  pending: string,
  punct = DEFAULT_PUNCT,
  strokes: readonly number[] = unitStrokes(units, punct),
): LineJudgement {
  const states: UnitState[] = new Array(units.length).fill(0);
  let correctUnits = 0;
  let correctStrokes = 0;
  for (let i = 0; i < typed.length; i++) {
    if (i < units.length && typed[i] === units[i]) {
      states[i] = 1;
      correctUnits++;
      correctStrokes += strokes[i] ?? 1;
    } else if (i < units.length) {
      states[i] = 2;
    }
  }
  let typedUnits = typed.length;
  const at = typed.length;
  if (pending !== "") {
    typedUnits++;
    if (pendingCompatible(pending, units, at, punct)) {
      correctUnits++;
      // 끝까지 치면 확정되므로, 조합 중에는 (그 단위의 키 수 - 1)까지만 준다.
      correctStrokes += Math.min(pending.length, Math.max((strokes[at] ?? 1) - 1, 0));
    } else if (at < units.length) {
      states[at] = 2;
    }
  }
  return { states, tally: { correctUnits, typedUnits, correctStrokes } };
}
