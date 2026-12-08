/**
 * 읽기 채우기 (docs/02 §2.3, docs/03 §5).
 * 순서: 루비(이미 Segment에 있음) > 줄 읽기 파일(.reading.txt) > ReadingProvider(kuromoji).
 */
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import kuromoji from "kuromoji";
import { toHiragana } from "../core/kana.ts";
import { type Segment, isKanji } from "../core/text.ts";

export type Token = { surface: string; reading?: string };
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

function runsFromProvider(text: string, provider: ReadingProvider): Run[] {
  const runs: Run[] = [];
  let pos = 0;
  for (const tok of provider.tokenize(text)) {
    const len = [...tok.surface].length;
    if (tok.reading && [...tok.surface].some(isKanji)) {
      const aligned = alignReading(tok.surface, tok.reading);
      if (aligned) for (const r of aligned) runs.push({ start: r.start + pos, end: r.end + pos, reading: r.reading });
    }
    pos += len;
  }
  return runs;
}

/** 한 줄의 Segment에서 읽기가 비어 있는 한자를 채운다. 루비 Segment는 그대로 둔다. */
export function fillLine(
  segs: Segment[],
  opts: { lineReading?: string | null; provider?: ReadingProvider },
): Segment[] {
  if (!needsReading(segs)) return segs;
  const { text, posToSeg } = alignSurface(segs);
  let runs: Run[] | null = null;
  if (opts.lineReading) runs = alignReading(text, opts.lineReading);
  if (!runs && opts.provider) runs = runsFromProvider(text, opts.provider);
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
          })),
      });
    });
  });
  return kuromojiPromise;
}
