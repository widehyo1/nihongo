/**
 * 단어 분석과 글별 단어 색인 (docs/06 §5.2, T10).
 * - 단어 열쇠 `기본형|읽기`: kuromoji의 basic_form과 그 기본형의 읽기(히라가나).
 * - 색인 dataDir/index/<sha1>.json: 단어 열쇠 → 줄 번호 목록·표면형, 줄마다 토큰 위치.
 *   글을 처음 열 때 만들고, sha1(글 내용)이나 provider가 바뀌면 다시 만든다.
 * - 위치(start·end)는 줄의 표기(Segment surface를 이은 글자열) 안의 코드 포인트 위치다. 읽기 편집과 무관하다.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { toHiragana } from "../core/kana.ts";
import type { Line } from "../core/text.ts";
import { type LoadedText, readText, scanTexts } from "./library.ts";
import type { ReadingProvider, Token } from "./reading.ts";

/** 2: 반각 가타카나 읽기를 히라가나로 */
export const INDEX_VERSION = 2;

/** 한 줄 안의 단어 하나. */
export type WordToken = {
  key: string;
  basic: string;
  reading: string;
  surface: string;
  pos: string;
  start: number;
  end: number;
};

export type WordInfo = {
  key: string;
  basic: string;
  reading: string;
  pos: string;
  /** 나온 줄 번호(0부터, 겹침 없이 오름차순) */
  lines: number[];
  /** 나온 횟수 */
  count: number;
  /** 글에 나온 표면형(활용형 포함) */
  surfaces: string[];
};

/** 색인 파일 형식. tokens[줄] = [start, end, 단어 열쇠][] */
export type WordIndex = {
  version: number;
  sha1: string;
  provider: string;
  words: Record<string, WordInfo>;
  tokens: [number, number, string][][];
};

/** 내용어가 아닌 품사(목록의 content 거르기에 쓴다). */
const FUNCTION_POS = new Set(["助詞", "助動詞", "記号", "フィラー", "その他", "接頭詞"]);
export const isContentPos = (pos: string) => !FUNCTION_POS.has(pos);

export const wordKey = (basic: string, reading: string) => `${basic}|${reading}`;

/** 줄의 표기: Segment surface를 잇는다. */
export const lineText = (l: Line) => l.segments.map((s) => s.surface).join("");

const hasWordChar = (s: string) => /[\p{L}\p{N}]/u.test(s);

/**
 * 기본형의 읽기. 활용형(走れ/はしれ)이면 표면형과 기본형의 공통 앞부분을 기준으로 송장 가나를 바꿔 끼운다(→ はしる).
 * 맞지 않으면 기본형만 따로 분석한 읽기, 그것도 없으면 표면형 읽기.
 */
function basicReading(tok: Token, basic: string, provider: ReadingProvider): string {
  // 사전에 없는 반각 가타카나(ｿﾝﾅ)는 읽기가 없어 표기를 쓴다. NFKC로 전각을 거쳐 히라가나로(→ そんな)
  const surfReading = toHiragana((tok.reading ?? tok.surface).normalize("NFKC"));
  if (basic === tok.surface) return surfReading;
  const s = [...tok.surface];
  const b = [...basic];
  let p = 0;
  while (p < s.length && p < b.length && s[p] === b[p]) p++;
  const sTail = toHiragana(s.slice(p).join(""));
  const bTail = toHiragana(b.slice(p).join(""));
  if (p > 0 && tok.reading && /^[ぁ-ゖー]*$/u.test(sTail + bTail) && surfReading.endsWith(sTail)) {
    return surfReading.slice(0, surfReading.length - sTail.length) + bTail;
  }
  const alone = provider.tokenize(basic);
  if (alone.length === 1 && alone[0]!.reading) return toHiragana(alone[0]!.reading);
  return surfReading;
}

/** 한 줄의 글자열을 단어로 나눈다. 기호·공백 토큰은 뺀다. */
export function analyzeText(text: string, provider: ReadingProvider): WordToken[] {
  const out: WordToken[] = [];
  let pos = 0;
  for (const tok of provider.tokenize(text)) {
    const len = [...tok.surface].length;
    const start = pos;
    pos += len;
    const p = tok.pos ?? "";
    if (p === "記号" || !hasWordChar(tok.surface)) continue;
    const basic = tok.basic ?? tok.surface;
    const reading = basicReading(tok, basic, provider);
    out.push({ key: wordKey(basic, reading), basic, reading, surface: tok.surface, pos: p, start, end: start + len });
  }
  return out;
}

/** 글 하나의 단어 색인을 만든다. */
export function buildIndex(t: LoadedText, provider: ReadingProvider): WordIndex {
  const words: Record<string, WordInfo> = {};
  const tokens: [number, number, string][][] = [];
  t.doc.lines.forEach((l, li) => {
    const row: [number, number, string][] = [];
    for (const w of analyzeText(lineText(l), provider)) {
      row.push([w.start, w.end, w.key]);
      const info = (words[w.key] ??= { key: w.key, basic: w.basic, reading: w.reading, pos: w.pos, lines: [], count: 0, surfaces: [] });
      info.count++;
      if (info.lines.at(-1) !== li) info.lines.push(li);
      if (!info.surfaces.includes(w.surface)) info.surfaces.push(w.surface);
    }
    tokens.push(row);
  });
  return { version: INDEX_VERSION, sha1: t.sha1, provider: provider.name, words, tokens };
}

export const indexPath = (dataDir: string, sha1: string) => join(dataDir, "index", `${sha1}.json`);

/** 메모리 캐시(최근 것 몇 개). 열쇠: dataDir + sha1 + provider */
const memo = new Map<string, WordIndex>();
const MEMO_MAX = 300;
function remember(k: string, idx: WordIndex) {
  memo.delete(k);
  memo.set(k, idx);
  if (memo.size > MEMO_MAX) memo.delete(memo.keys().next().value!);
}

/** 색인을 읽는다. 없거나 판·provider가 다르면 만들어 저장한다. */
export async function loadIndex(dataDir: string, t: LoadedText, provider: ReadingProvider): Promise<WordIndex> {
  const k = `${dataDir}\0${t.sha1}\0${provider.name}`;
  const hit = memo.get(k);
  if (hit) return hit;
  const path = indexPath(dataDir, t.sha1);
  try {
    const f = JSON.parse(await readFile(path, "utf8")) as WordIndex;
    if (f.version === INDEX_VERSION && f.sha1 === t.sha1 && f.provider === provider.name) {
      remember(k, f);
      return f;
    }
  } catch {
    // 없음·손상 → 새로 만든다
  }
  const idx = buildIndex(t, provider);
  await mkdir(join(dataDir, "index"), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(idx));
  await rename(tmp, path);
  remember(k, idx);
  return idx;
}

/** 줄 line의 글자 위치 offset에 있는 단어. 없으면 null. */
export function wordAt(idx: WordIndex, line: number, offset: number): (WordInfo & { start: number; end: number }) | null {
  const row = idx.tokens[line];
  if (!row) return null;
  const hit = row.find(([s, e]) => s <= offset && offset < e);
  if (!hit) return null;
  return { ...idx.words[hit[2]]!, start: hit[0], end: hit[1] };
}

export type WordPlace = { id: string; title: string; sha1: string; lines: number[]; surfaces: string[] };

/** 단어 열쇠가 나온 글·줄. 색인이 없는 글은 이때 만든다. 읽을 수 없는 글은 건너뛴다. */
export async function wordsWhere(textsDir: string, dataDir: string, provider: ReadingProvider, key: string): Promise<WordPlace[]> {
  let entries;
  try {
    entries = await scanTexts(textsDir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  const out: WordPlace[] = [];
  for (const en of entries) {
    if (!en.sha1) continue;
    const k = `${dataDir}\0${en.sha1}\0${provider.name}`;
    let idx = memo.get(k);
    if (!idx) {
      try {
        idx = await loadIndex(dataDir, await readText(textsDir, en.id), provider);
      } catch {
        continue;
      }
    }
    const w = idx.words[key];
    if (w) out.push({ id: en.id, title: en.title, sha1: en.sha1, lines: w.lines, surfaces: w.surfaces });
  }
  return out;
}
