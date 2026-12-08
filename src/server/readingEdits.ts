/**
 * 사용자가 고친 읽기 (docs/03 M8).
 *
 * 편집은 "자동으로 채운 줄"(캐시된 기본 줄)의 Segment 범위 [start, end)를 기준으로 저장한다.
 * 범위를 합쳐 한 Segment로 만들 수 있어서, 글자마다 따로 읽힌 八/日을 八日(ようか)로 고칠 수 있다.
 * 저장 위치: dataDir/readings/<sha1>.edits.json. 읽기 파일(.reading.txt)이 바뀌면 기본 줄이 달라질 수 있어
 * readingKey가 다른 편집은 쓰지 않는다.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { toHiragana } from "../core/kana.ts";
import type { Line, Segment } from "../core/text.ts";
import { ValidationError } from "./store.ts";

export type ReadingEdit = { line: number; start: number; end: number; reading: string };
type EditsFile = { version: 1; readingKey: string; edits: ReadingEdit[] };

/** 가나·장음만 받는다. 가타카나는 히라가나로 바꾼다. */
export function validateReading(v: unknown): string {
  if (typeof v !== "string") throw new ValidationError("읽기가 문자열이 아닙니다");
  const r = toHiragana(v.trim());
  if (r === "" || !/^[ぁ-ゖー]+$/u.test(r)) throw new ValidationError("읽기는 가나(히라가나·가타카나)와 ー만 쓸 수 있습니다");
  return r;
}

/** 기본 줄에 편집을 적용한다. 모든 Segment에 기본 줄 기준 위치 span을 붙인다. */
export function applyEdits(baseLines: Line[], edits: ReadingEdit[]): Line[] {
  return baseLines.map((l, li) => {
    const mine = edits
      .filter((e) => e.line === li && e.start >= 0 && e.end <= l.segments.length && e.start < e.end)
      .sort((a, b) => a.start - b.start);
    const out: Segment[] = [];
    let i = 0;
    for (const e of mine) {
      if (e.start < i) continue; // 겹치면 앞의 것만
      for (; i < e.start; i++) out.push({ ...l.segments[i]!, span: [i, i + 1] });
      const surface = l.segments.slice(e.start, e.end).map((s) => s.surface).join("");
      out.push({ surface, reading: e.reading, ruby: true, user: true, span: [e.start, e.end] });
      i = e.end;
    }
    for (; i < l.segments.length; i++) out.push({ ...l.segments[i]!, span: [i, i + 1] });
    return { segments: out };
  });
}

/** 같은 줄에서 범위가 겹치는 편집을 지우고, reading이 있으면 새 편집을 넣는다. */
export function upsertEdit(
  edits: ReadingEdit[],
  e: { line: number; start: number; end: number; reading: string | null },
): ReadingEdit[] {
  const kept = edits.filter((x) => x.line !== e.line || x.end <= e.start || x.start >= e.end);
  if (e.reading === null) return kept;
  return [...kept, { line: e.line, start: e.start, end: e.end, reading: e.reading }];
}

const editsPath = (dataDir: string, sha1: string) => join(dataDir, "readings", `${sha1}.edits.json`);

export async function loadEdits(dataDir: string, sha1: string, readingKey: string): Promise<ReadingEdit[]> {
  try {
    const f = JSON.parse(await readFile(editsPath(dataDir, sha1), "utf8")) as EditsFile;
    return f.version === 1 && f.readingKey === readingKey ? f.edits : [];
  } catch {
    return [];
  }
}

export async function saveEdits(dataDir: string, sha1: string, readingKey: string, edits: ReadingEdit[]): Promise<void> {
  const path = editsPath(dataDir, sha1);
  await mkdir(join(dataDir, "readings"), { recursive: true });
  const body: EditsFile = { version: 1, readingKey, edits };
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(body, null, 1));
  await rename(tmp, path);
}
