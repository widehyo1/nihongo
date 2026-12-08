/** 결과 요약 (docs/02 §5.3, §6). 끝났거나 그만둔 세션에서 결과 화면과 기록에 쓸 값을 뽑는다. */
import { type Session, snapshot } from "./session.ts";
import { perMinute } from "./metrics.ts";

export type Summary = {
  kpm: number;
  cpm: number;
  accuracy: number;
  elapsedMs: number;
  linesDone: number;
  completed: boolean;
  /** 틀린 단위가 속한 Segment의 표시 글자 → 틀린 횟수 */
  typos: Record<string, number>;
};

export function summarize(s: Session, now: number = s.finishedAt ?? 0): Summary {
  const snap = snapshot(s, now);
  let correctChars = 0;
  const typos: Record<string, number> = {};
  s.history.forEach((h, li) => {
    const t = s.lines[li]!;
    const segOk = new Map<number, boolean>();
    t.segOf.forEach((si, ui) => {
      const ok = h.states[ui] === 1;
      segOk.set(si, (segOk.get(si) ?? true) && ok);
      if (h.states[ui] === 2) {
        const key = t.segments[si]!.surface;
        typos[key] = (typos[key] ?? 0) + 1;
      }
    });
    for (const [si, ok] of segOk) if (ok) correctChars += [...t.segments[si]!.surface].length;
  });
  return {
    kpm: snap.kpm,
    cpm: perMinute(correctChars, snap.elapsedMs),
    accuracy: snap.accuracy,
    elapsedMs: snap.elapsedMs,
    // 끝까지 친 줄만 센다(시간 종료·중단 때 치던 줄은 집계에는 들어가도 줄 수에는 넣지 않는다).
    linesDone: Math.min(s.lineIdx, s.lines.length),
    completed: s.lineIdx >= s.lines.length,
    typos,
  };
}

/** 오타 상위 n개 (많은 순, 같으면 글자 순). */
export function topTypos(typos: Record<string, number>, n = 10): [string, number][] {
  return Object.entries(typos)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, n);
}
