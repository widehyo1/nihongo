/**
 * 사용자가 고친 읽기 (docs/03 M8).
 *
 * 편집은 "자동으로 채운 줄"(캐시된 기본 줄)의 Segment 범위 [start, end)를 기준으로 저장한다.
 * 범위를 합쳐 한 Segment로 만들 수 있어서, 글자마다 따로 읽힌 八/日을 八日(ようか)로 고칠 수 있다.
 * 저장 위치: dataDir/readings/<sha1>.edits.json. 읽기 파일(.reading.txt)이 바뀌면 기본 줄이 달라질 수 있어
 * readingKey가 다른 편집은 쓰지 않는다.
 *
 * 사용자 읽기 사전(docs/06 §5.2)이 바뀌면 기본 줄의 Segment 경계가 달라질 수 있다(八/日 → 八日).
 * 그래서 편집에 닻(at: 줄 안의 글자 위치, surface: 범위의 표기)을 붙여 두고, 기본 줄이 바뀌면 닻으로 위치를 다시 찾는다.
 * 편집 열쇠(editsKey)에는 사전 해시를 넣지 않는다. 사전 해시는 읽기 캐시 열쇠(cacheKey)에만 들어간다.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { toHiragana } from "../core/kana.ts";
import type { Line, Segment } from "../core/text.ts";
import type { LoadedText } from "./library.ts";
import { type ReadingProvider, fillLine } from "./reading.ts";
import { ValidationError } from "./store.ts";
import { loadUserDict } from "./userReadings.ts";

/** at·surface: 닻(위치를 다시 찾는 기준). stale: 지금 기본 줄에서 닻을 찾지 못한 편집(적용하지 않고 파일에는 남긴다). */
export type ReadingEdit = { line: number; start: number; end: number; reading: string; at?: number; surface?: string; stale?: boolean };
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
      .filter((e) => !e.stale && e.line === li && e.start >= 0 && e.end <= l.segments.length && e.start < e.end)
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
  const kept = edits.filter((x) => x.stale || x.line !== e.line || x.end <= e.start || x.start >= e.end);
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

/** Segment마다 줄 안의 시작 글자 위치(코드 포인트). 길이는 segs.length + 1. */
export function segOffsets(segs: Segment[]): number[] {
  const out = [0];
  for (const s of segs) out.push(out.at(-1)! + [...s.surface].length);
  return out;
}

const joinSurface = (segs: Segment[], a: number, b: number) => segs.slice(a, b).map((s) => s.surface).join("");

/**
 * 편집을 지금 기본 줄에 맞춘다. 닻이 없는 편집(예전 파일, 방금 저장한 편집)은 지금 위치로 닻을 붙인다.
 * 닻이 있으면 위치가 맞는지 보고, 아니면 같은 글자 위치·같은 표기의 범위를 다시 찾는다. 못 찾으면 stale.
 */
export function anchorEdits(baseLines: Line[], edits: ReadingEdit[]): ReadingEdit[] {
  return edits.map((e) => {
    const segs = baseLines[e.line]?.segments;
    const { stale: _s, ...plain } = e;
    if (!segs) return { ...plain, stale: true };
    const off = segOffsets(segs);
    const inBounds = e.start >= 0 && e.end <= segs.length && e.start < e.end;
    if (e.surface === undefined || e.at === undefined) {
      if (!inBounds) return { ...plain, stale: true };
      return { ...plain, at: off[e.start]!, surface: joinSurface(segs, e.start, e.end) };
    }
    if (inBounds && off[e.start] === e.at && joinSurface(segs, e.start, e.end) === e.surface) return plain;
    const a = off.indexOf(e.at);
    if (a >= 0 && a < segs.length) {
      let s = "";
      for (let b = a; b < segs.length && s.length < e.surface.length; ) {
        s += segs[b]!.surface;
        b++;
        if (s === e.surface) return { ...plain, start: a, end: b };
      }
    }
    return { ...plain, stale: true };
  });
}

/**
 * 같은 단어 찾기 (docs/06 §4.3, T12): 기본 줄 [start, end) 범위와 표기가 같은 Segment 범위를 글 전체에서 찾는다.
 * 본문 루비(ruby이고 auto가 아님)가 든 범위는 고치지 않으므로 뺀다. 결과에는 주어진 범위도 들어 있다.
 */
export function findSameRanges(
  baseLines: Line[],
  line: number,
  start: number,
  end: number,
): { surface: string; ranges: { line: number; start: number; end: number }[] } {
  const surface = joinSurface(baseLines[line]!.segments, start, end);
  const fixed = (s: Segment) => s.ruby && !s.auto;
  const ranges: { line: number; start: number; end: number }[] = [];
  baseLines.forEach((l, li) => {
    const segs = l.segments;
    for (let a = 0; a < segs.length; ) {
      let s = "";
      let b = a;
      while (b < segs.length && s.length < surface.length) s += segs[b++]!.surface;
      if (s === surface && !segs.slice(a, b).some(fixed)) {
        ranges.push({ line: li, start: a, end: b });
        a = b;
      } else {
        a++;
      }
    }
  });
  return { surface, ranges };
}

/** 읽기 캐시 형식. readingKey는 캐시 열쇠(cacheKey). */
type ReadingCache = { version: number; sha1: string; readingKey: string; provider: string; lines: Line[] };

/** 본문 파싱(text.ts)이나 읽기 채우기 규칙이 바뀌면 올린다. 2: 루비 괄호 ＜＞·<> 추가, 3: 사용자 읽기 사전 단계 */
const CACHE_VERSION = 3;
/** 편집 열쇠의 판. 올리면 모든 글의 편집이 버려지므로 CACHE_VERSION과 따로 둔다. */
const EDITS_KEY_VERSION = 2;

/** 편집 열쇠: 읽기 파일과 provider가 같으면 같다(사용자 사전과는 무관). */
export function editsKey(t: LoadedText, provider: string): string {
  return createHash("sha1")
    .update(`${EDITS_KEY_VERSION}\0${provider}\0${(t.readingLines ?? []).join("\n")}`)
    .digest("hex");
}

/** 읽기 캐시 열쇠: 편집 열쇠 + 채우기 규칙 판 + 사용자 읽기 사전 해시. */
export function readingKey(t: LoadedText, provider: string, userDictHash: string): string {
  return createHash("sha1").update(`${CACHE_VERSION}\0${editsKey(t, provider)}\0${userDictHash}`).digest("hex");
}

/** 읽기를 채운 줄. dataDir/readings/<sha1>.json에 캐시한다. key는 편집 열쇠. */
export async function linesWithReading(
  t: LoadedText,
  dataDir: string,
  getProvider: () => Promise<ReadingProvider>,
): Promise<{ lines: Line[]; key: string }> {
  const dir = join(dataDir, "readings");
  const path = join(dir, `${t.sha1}.json`);
  const provider = await getProvider();
  const userDict = await loadUserDict(dataDir);
  const key = editsKey(t, provider.name);
  const cacheKey = readingKey(t, provider.name, userDict.hash);
  try {
    const cached = JSON.parse(await readFile(path, "utf8")) as ReadingCache;
    if (cached.version === CACHE_VERSION && cached.readingKey === cacheKey) return { lines: cached.lines, key };
  } catch {
    // 캐시 없음 또는 손상 → 새로 만든다
  }
  const lines: Line[] = t.doc.lines.map((l, i) => ({
    segments: fillLine(l.segments, { lineReading: t.readingLines?.[i], provider, userDict }),
  }));
  const body: ReadingCache = { version: CACHE_VERSION, sha1: t.sha1, readingKey: cacheKey, provider: provider.name, lines };
  await mkdir(dir, { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(body));
  await rename(tmp, path);
  return { lines, key };
}

/**
 * 자동으로 채운 기본 줄(base)에 사용자 편집을 적용한 줄(lines). edits는 base에 맞춘(anchorEdits) 편집.
 * 닻을 새로 붙였거나 위치가 바뀌었으면 편집 파일을 다시 쓴다.
 */
export async function linesForClient(t: LoadedText, dataDir: string, getProvider: () => Promise<ReadingProvider>) {
  const { lines: base, key } = await linesWithReading(t, dataDir, getProvider);
  const raw = await loadEdits(dataDir, t.sha1, key);
  const edits = anchorEdits(base, raw);
  if (JSON.stringify(edits) !== JSON.stringify(raw)) await saveEdits(dataDir, t.sha1, key, edits);
  return { lines: applyEdits(base, edits), base, key, edits };
}
