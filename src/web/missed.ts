/**
 * 연습 결과의 "틀린 글자가 든 단어" (docs/06 §5.3, T19).
 * 틀린 단위가 속한 Segment의 자리(원문 줄, 줄 표기 안의 코드 포인트 위치)를 모아 T10 단어 색인(/api/words/at)으로 단어를 찾는다.
 * 조사·조동사처럼 사전에 넣을 일이 드문 품사는 뺀다.
 */
import type { Session } from "../core/session.ts";
import type { Segment } from "../core/text.ts";

/** 틀린 자리. line은 원문 줄 번호(0부터), offset은 그 줄 Segment 표기를 이은 글자열 안의 위치 */
export type MissedPlace = { line: number; offset: number; count: number };
export type MissedWord = { key: string; word: string; reading: string; surface: string; line: number; count: number };

const SKIP_POS = new Set(["助詞", "助動詞", "記号", "フィラー", "その他", "接頭詞"]);

/**
 * 세션 기록에서 틀린 Segment 자리를 뽑는다(많이 틀린 순).
 * lineOf(화면 줄 번호) → 원문 줄 번호, sourceSegs(원문 줄) → 그 줄 Segment(화면 줄의 Segment와 같은 참조).
 */
export function missedPlaces(
  session: Session,
  lineOf: (displayIdx: number) => number,
  sourceSegs: (line: number) => readonly Segment[],
): MissedPlace[] {
  const places = new Map<string, MissedPlace>();
  session.history.forEach((h, di) => {
    const t = session.lines[di];
    if (!t) return;
    const line = lineOf(di);
    const segs = sourceSegs(line);
    t.segOf.forEach((si, ui) => {
      if (h.states[ui] !== 2) return;
      const idx = segs.indexOf(t.segments[si]!);
      if (idx < 0) return;
      const offset = segs.slice(0, idx).reduce((n, s) => n + [...s.surface].length, 0);
      const k = `${line}:${offset}`;
      const p = places.get(k) ?? { line, offset, count: 0 };
      p.count++;
      places.set(k, p);
    });
  });
  return [...places.values()].sort((a, b) => b.count - a.count || a.line - b.line || a.offset - b.offset);
}

type WordAt = { key: string; basic: string; reading: string; pos: string; surfaces: string[]; start: number; end: number } | null;

/** 자리마다 단어를 찾는다. 같은 단어는 하나로 묶고 틀린 횟수를 더한다. 찾지 못한 자리는 건너뛴다 */
export async function missedWords(id: string, places: MissedPlace[], limit = 12): Promise<MissedWord[]> {
  const out = new Map<string, MissedWord>();
  const found = await Promise.all(
    places.slice(0, limit * 2).map(async (p) => {
      try {
        const res = await fetch(`/api/words/at?id=${encodeURIComponent(id)}&line=${p.line}&offset=${p.offset}`);
        if (!res.ok) return null;
        const w = ((await res.json()) as { word: WordAt }).word;
        return w ? { p, w } : null;
      } catch {
        return null;
      }
    }),
  );
  for (const f of found) {
    if (!f || SKIP_POS.has(f.w.pos) || !f.w.reading) continue;
    const prev = out.get(f.w.key);
    if (prev) prev.count += f.p.count;
    else out.set(f.w.key, { key: f.w.key, word: f.w.basic, reading: f.w.reading, surface: f.w.surfaces[0] ?? f.w.basic, line: f.p.line, count: f.p.count });
  }
  return [...out.values()].sort((a, b) => b.count - a.count).slice(0, limit);
}
