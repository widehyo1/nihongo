/**
 * 읽기 채우기 (docs/02 §2.3, docs/03 §5).
 * 순서: 루비(이미 Segment에 있음) > 줄 읽기 파일(.reading.txt) > 사용자 읽기 사전(docs/06 §5.2) > ReadingProvider(kuromoji).
 */
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import kuromoji from "kuromoji";
import { toHiragana } from "../core/kana.ts";
import { type Segment, isKanji } from "../core/text.ts";
import type { UserDict } from "./userReadings.ts";

/** basic: 기본형(kuromoji basic_form), pos: 품사 대분류. 둘 다 없을 수 있다(시험용 provider 등). */
export type Token = { surface: string; reading?: string; basic?: string; pos?: string };
export type ReadingProvider = { name: string; tokenize(text: string): Token[] };

export type Run = { start: number; end: number; reading: string };

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * 표면형과 히라가나 읽기를 맞춰 한자 덩어리마다 읽기를 구한다. 위치는 코드 포인트 단위다.
 * 한자가 아닌 글자는 그대로(가타카나는 히라가나로 바꿔) 맞아야 한다. 맞지 않으면 null.
 */
export function alignReading(surface: string, reading: string): Run[] | null {
  const chars = [...surface];
  const runs: { start: number; end: number }[] = [];
  let re = "^";
  for (let i = 0; i < chars.length; ) {
    if (isKanji(chars[i]!)) {
      let j = i;
      while (j < chars.length && isKanji(chars[j]!)) j++;
      runs.push({ start: i, end: j });
      re += "(.+?)";
      i = j;
    } else {
      re += escapeRe(toHiragana(chars[i]!));
      i++;
    }
  }
  re += "$";
  const m = new RegExp(re, "u").exec(toHiragana(reading));
  if (!m) return null;
  return runs.map((r, k) => ({ ...r, reading: m[k + 1]! }));
}

/** 정렬용 표면형: 루비 Segment는 읽기(히라가나)로 바꿔서 기준점으로 쓴다. posToSeg는 각 글자의 Segment 번호. */
function alignSurface(segs: Segment[]): { text: string; posToSeg: number[] } {
  let text = "";
  const posToSeg: number[] = [];
  segs.forEach((s, i) => {
    const piece = s.ruby ? s.reading : s.surface;
    for (const ch of piece) {
      text += ch;
      posToSeg.push(i);
    }
  });
  return { text, posToSeg };
}

function needsReading(segs: Segment[]): boolean {
  return segs.some((s) => !s.ruby && s.reading === "" && isKanji(s.surface));
}

function runsFromTokens(tokens: Token[]): Run[] {
  const runs: Run[] = [];
  let pos = 0;
  for (const tok of tokens) {
    const len = [...tok.surface].length;
    if (tok.reading && [...tok.surface].some(isKanji)) {
      const aligned = alignReading(tok.surface, tok.reading);
      if (aligned) for (const r of aligned) runs.push({ start: r.start + pos, end: r.end + pos, reading: r.reading });
    }
    pos += len;
  }
  return runs;
}

/**
 * 사용자 읽기 사전의 표기를 줄에서 찾는다(왼쪽부터, 긴 표기 먼저, 겹치지 않게).
 * 토큰이 있으면 표기의 앞뒤가 토큰 경계여야 한다(日本語 안의 日本 같은 부분 일치를 막는다).
 * 토큰이 없으면 앞뒤에 한자가 붙어 있지 않아야 한다.
 */
export function userDictRuns(text: string, dict: UserDict, tokens?: Token[]): Run[] {
  if (dict.entries.size === 0) return [];
  const chars = [...text];
  let bounds: Set<number> | null = null;
  if (tokens) {
    bounds = new Set([0]);
    let p = 0;
    for (const t of tokens) bounds.add((p += [...t.surface].length));
  }
  const runs: Run[] = [];
  for (let i = 0; i < chars.length; ) {
    const cands = bounds && !bounds.has(i) ? undefined : dict.byFirst.get(chars[i]!);
    let next = i + 1;
    for (const surface of cands ?? []) {
      const sc = [...surface];
      const j = i + sc.length;
      if (j > chars.length || chars.slice(i, j).join("") !== surface) continue;
      if (bounds) {
        if (!bounds.has(j)) continue;
      } else if ((isKanji(sc[0]!) && i > 0 && isKanji(chars[i - 1]!)) || (isKanji(sc.at(-1)!) && j < chars.length && isKanji(chars[j]!))) {
        continue;
      }
      const aligned = alignReading(surface, dict.entries.get(surface)!);
      if (!aligned) continue;
      for (const r of aligned) runs.push({ start: r.start + i, end: r.end + i, reading: r.reading });
      next = j;
      break;
    }
    i = next;
  }
  return runs;
}

/** 한 줄의 Segment에서 읽기가 비어 있는 한자를 채운다. 루비 Segment는 그대로 둔다. */
export function fillLine(
  segs: Segment[],
  opts: { lineReading?: string | null; provider?: ReadingProvider; userDict?: UserDict },
): Segment[] {
  if (!needsReading(segs)) return segs;
  const { text, posToSeg } = alignSurface(segs);
  let runs: Run[] | null = null;
  if (opts.lineReading) runs = alignReading(text, opts.lineReading);
  if (!runs && (opts.provider || opts.userDict)) {
    const tokens = opts.provider?.tokenize(text);
    const mine = opts.userDict ? userDictRuns(text, opts.userDict, tokens) : [];
    // 사용자 사전이 맞춘 자리와 겹치는 kuromoji 읽기는 버린다.
    const overlaps = (r: Run) => mine.some((m) => r.start < m.end && m.start < r.end);
    runs = [...mine, ...(tokens ? runsFromTokens(tokens).filter((r) => !overlaps(r)) : [])];
  }
  if (!runs) return segs;

  const startAt = new Map<number, { endSeg: number; reading: string }>();
  for (const r of runs) {
    const a = posToSeg[r.start];
    const b = posToSeg[r.end - 1];
    if (a === undefined || b === undefined) continue;
    if (segs.slice(a, b + 1).some((s) => s.ruby)) continue;
    startAt.set(a, { endSeg: b, reading: toHiragana(r.reading) });
  }
  const out: Segment[] = [];
  for (let i = 0; i < segs.length; i++) {
    const hit = startAt.get(i);
    if (hit) {
      const surface = segs.slice(i, hit.endSeg + 1).map((s) => s.surface).join("");
      out.push({ surface, reading: hit.reading, ruby: true, auto: true });
      i = hit.endSeg;
    } else {
      out.push(segs[i]!);
    }
  }
  return out;
}

let kuromojiPromise: Promise<ReadingProvider> | null = null;

/** kuromoji(IPADIC) 기반 ReadingProvider. 사전을 한 번만 읽는다. */
export function kuromojiProvider(): Promise<ReadingProvider> {
  kuromojiPromise ??= new Promise((resolve, reject) => {
    const require = createRequire(import.meta.url);
    const dicPath = join(dirname(require.resolve("kuromoji/package.json")), "dict");
    kuromoji.builder({ dicPath }).build((err, tokenizer) => {
      if (err) {
        kuromojiPromise = null;
        reject(err);
        return;
      }
      resolve({
        name: "kuromoji-ipadic",
        tokenize: (text) =>
          tokenizer.tokenize(text).map((t) => ({
            surface: t.surface_form,
            reading: t.reading && t.reading !== "*" ? t.reading : undefined,
            basic: t.basic_form && t.basic_form !== "*" ? t.basic_form : undefined,
            pos: t.pos,
          })),
      });
    });
  });
  return kuromojiPromise;
}
