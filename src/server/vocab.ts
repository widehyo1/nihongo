/**
 * 단어장 저장 (docs/06 §4.5, §5.1, T17).
 *   dataDir/vocab/words.json  {version: 1, words: {단어 열쇠: VocabWord}}
 * 단어 열쇠는 `기본형|읽기`(06 §5.2). 복습 카드는 cards.ts(dataDir/study/)에 둔다(06 §9-4).
 * 넣을 때 read·write·meaning 카드를 태그 'vocab'으로 함께 만든다. 빼도 카드(복습 기록)는 남긴다.
 * 쓰기는 임시 파일 → rename. 같은 dataDir의 쓰기는 한 줄로 세운다.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { toHiragana } from "../core/kana.ts";
import { type Card, isDue, makeKey, parseKey } from "../core/srs.ts";
import { addCards, getCards } from "./cards.ts";
import { type IdMap, onTextIdsMoved } from "./folders.ts";
import { type LoadedText, readText, scanTexts } from "./library.ts";
import type { ReadingProvider } from "./reading.ts";
import { ValidationError } from "./store.ts";
import { type WordIndex, lineText, loadIndex } from "./wordIndex.ts";

/** 단어장에 넣은 자리(줄 주소, 06 §5.2). text는 넣을 때의 그 줄 글자열 */
export type VocabContext = { textId: string; line: number; text: string; added: string };

export type VocabWord = {
  /** 단어 열쇠 `기본형|읽기` */
  key: string;
  /** 기본형 */
  word: string;
  /** 읽기(히라가나) */
  reading: string;
  /** 내가 고른 뜻 한 줄 */
  meaning: string;
  tags: string[];
  added: string;
  contexts: VocabContext[];
};

export type VocabAddInput = {
  key: string;
  meaning?: string;
  context?: { textId: string; line: number; text?: string } | null;
  tags?: string[];
};

export type VocabPatch = { meaning?: string; tags?: string[] };

type WordsFile = { version: 1; words: Record<string, VocabWord> };

/** 단어장 카드에 붙이는 태그. study.ts의 vocab 덱이 이것으로 고른다 */
export const VOCAB_TAG = "vocab";
const MEANING_MAX = 200;
const TAG_MAX = 32;
const CONTEXT_TEXT_MAX = 2000;

const vocabDir = (dataDir: string) => join(dataDir, "vocab");
export const wordsPath = (dataDir: string) => join(vocabDir(dataDir), "words.json");

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// ---- 검사 ----

/** `기본형|읽기`. 읽기의 가타카나는 히라가나로 바꾼다. 카드 열쇠로 쓸 수 있어야 한다 */
export function validateVocabKey(v: unknown): string {
  if (typeof v !== "string") throw new ValidationError("key가 없습니다");
  const i = v.indexOf("|");
  if (i <= 0) throw new ValidationError(`단어 열쇠는 '기본형|읽기' 모양이어야 합니다: ${v}`);
  const key = `${v.slice(0, i)}|${toHiragana(v.slice(i + 1))}`;
  if (parseKey(`meaning:${key}`) === null) throw new ValidationError(`단어 열쇠가 잘못되었습니다: ${v}`);
  return key;
}

/** 뜻 한 줄: 줄바꿈은 공백으로, 앞뒤 공백을 지우고 MEANING_MAX자까지 */
export function cleanMeaning(v: unknown): string {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") throw new ValidationError("meaning이 문자열이 아닙니다");
  return [...v.replace(/\s+/g, " ").trim()].slice(0, MEANING_MAX).join("");
}

export function validateTags(v: unknown): string[] {
  if (!Array.isArray(v)) throw new ValidationError("tags가 문자열 목록이 아닙니다");
  const out: string[] = [];
  for (const t of v) {
    if (typeof t !== "string") throw new ValidationError("tags가 문자열 목록이 아닙니다");
    const s = t.trim();
    if (s === "") continue;
    if ([...s].length > TAG_MAX || /[\s,]/.test(s)) throw new ValidationError(`태그는 공백·쉼표 없이 ${TAG_MAX}자 이하입니다: ${t}`);
    if (!out.includes(s)) out.push(s);
  }
  return out;
}

export function validateAddInput(v: unknown): VocabAddInput {
  if (!isObj(v)) throw new ValidationError("본문이 객체가 아닙니다");
  const out: VocabAddInput = { key: validateVocabKey(v.key) };
  if (v.meaning !== undefined && v.meaning !== null) out.meaning = cleanMeaning(v.meaning);
  if (v.tags !== undefined) out.tags = validateTags(v.tags);
  const c = v.context;
  if (c !== undefined && c !== null) {
    if (!isObj(c) || typeof c.textId !== "string" || c.textId === "") throw new ValidationError("context.textId가 없습니다");
    if (typeof c.line !== "number" || !Number.isInteger(c.line) || c.line < 0) throw new ValidationError("context.line이 잘못되었습니다");
    if (c.text !== undefined && typeof c.text !== "string") throw new ValidationError("context.text가 문자열이 아닙니다");
    out.context = { textId: c.textId, line: c.line, ...(typeof c.text === "string" ? { text: c.text } : {}) };
  }
  return out;
}

// ---- 파일 ----

export async function loadWords(dataDir: string): Promise<Record<string, VocabWord>> {
  let raw: string;
  try {
    raw = await readFile(wordsPath(dataDir), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw e;
  }
  try {
    const f = JSON.parse(raw) as WordsFile;
    if (f.version === 1 && isObj(f.words)) return f.words;
  } catch {
    // 아래
  }
  // 손상: 지우지 않고 옆에 남겨 두고 빈 단어장으로 시작한다
  await rename(wordsPath(dataDir), `${wordsPath(dataDir)}.broken-${Date.now()}`).catch(() => undefined);
  return {};
}

async function saveWords(dataDir: string, words: Record<string, VocabWord>): Promise<void> {
  await mkdir(vocabDir(dataDir), { recursive: true });
  const path = wordsPath(dataDir);
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  const body: WordsFile = { version: 1, words };
  await writeFile(tmp, JSON.stringify(body, null, 1));
  await rename(tmp, path);
}

const queues = new Map<string, Promise<unknown>>();
function serial<T>(dataDir: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(dataDir) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  queues.set(dataDir, run.catch(() => undefined));
  return run;
}

// ---- 카드 ----

/**
 * 단어 하나의 카드 열쇠(05 §3). 표기가 히라가나만이면 표기 카드를, 가나만이면 읽기 카드를 만들지 않는다(묻는 것이 없다).
 */
export function cardKeysFor(key: string): string[] {
  const i = key.indexOf("|");
  const word = key.slice(0, i);
  const reading = key.slice(i + 1);
  const out: string[] = [];
  if (toHiragana(word) !== reading) out.push(makeKey("read", word, reading));
  if (word !== reading) out.push(makeKey("write", word, reading));
  out.push(makeKey("meaning", word, reading));
  return out;
}

/** 카드 숙련도 min(1, 간격/21일). 답한 적 없으면 0. ext/dict.ts의 cardMastery와 같은 식(05 §3.1) */
const MASTERED_DAYS = 21;
const mastery1 = (c: Card) => (c.last === undefined ? 0 : Math.min(1, c.interval / MASTERED_DAYS));

/** 단어의 숙련도(카드 평균, 카드가 없으면 null)와 복습 대상 여부(시기가 된 카드가 있나) */
export function cardState(cards: (Card | undefined)[], now: Date): { mastery: number | null; due: boolean } {
  const cs = cards.filter((c): c is Card => c !== undefined);
  if (cs.length === 0) return { mastery: null, due: false };
  return { mastery: cs.reduce((s, c) => s + mastery1(c), 0) / cs.length, due: cs.some((c) => isDue(c, now)) };
}

/** 단어장의 모든 카드 열쇠. vocab 덱을 단어장에 남은 단어로 좁힐 때 쓴다 */
export async function vocabCardKeys(dataDir: string): Promise<Set<string>> {
  const words = await serial(dataDir, () => loadWords(dataDir));
  return new Set(Object.keys(words).flatMap(cardKeysFor));
}

// ---- 공개 함수 ----

async function makeContext(
  c: NonNullable<VocabAddInput["context"]>,
  now: Date,
  lineOf?: (textId: string, line: number) => Promise<string | null>,
): Promise<VocabContext> {
  const text = c.text !== undefined && c.text !== "" ? c.text : ((await lineOf?.(c.textId, c.line)) ?? "");
  return { textId: c.textId, line: c.line, text: [...text].slice(0, CONTEXT_TEXT_MAX).join(""), added: now.toISOString() };
}

/** 뜻을 주지 않았을 때 채울 뜻(사전에서). 부르는 쪽이 준다. 없으면 "" */
export type MeaningLookup = (word: string, reading: string) => string;

/**
 * 단어를 넣는다. 이미 있으면 문맥(같은 글·줄은 한 번)과 태그를 더하고, 뜻을 주었으면 바꾼다.
 * 카드(read·write·meaning, 태그 'vocab')도 함께 만든다. 이미 있는 카드는 상태를 그대로 둔다.
 */
export async function addWord(
  dataDir: string,
  input: VocabAddInput,
  opts: { now?: Date; lookupMeaning?: MeaningLookup; lineOf?: (textId: string, line: number) => Promise<string | null> } = {},
): Promise<{ word: VocabWord; created: boolean; cards: Card[]; addedCards: number }> {
  const now = opts.now ?? new Date();
  const key = validateVocabKey(input.key);
  // 문맥 줄 글자열은 잠금 밖에서 구한다(글 읽기·분석이 느릴 수 있다)
  const ctx = input.context ? await makeContext(input.context, now, opts.lineOf) : null;
  const i = key.indexOf("|");
  const word = key.slice(0, i);
  const reading = key.slice(i + 1);
  const res = await serial(dataDir, async () => {
    const words = await loadWords(dataDir);
    const cur = words[key];
    let meaning = input.meaning;
    if ((meaning === undefined || meaning === "") && !cur?.meaning) meaning = cleanMeaning(opts.lookupMeaning?.(word, reading) ?? "");
    const next: VocabWord = cur
      ? { ...cur, contexts: [...cur.contexts], tags: [...cur.tags] }
      : { key, word, reading, meaning: "", tags: [], added: now.toISOString(), contexts: [] };
    if (meaning) next.meaning = meaning;
    for (const t of input.tags ?? []) if (!next.tags.includes(t)) next.tags.push(t);
    if (ctx && !next.contexts.some((c) => c.textId === ctx.textId && c.line === ctx.line)) next.contexts.push(ctx);
    words[key] = next;
    await saveWords(dataDir, words);
    return { word: next, created: !cur };
  });
  const { added, cards } = await addCards(dataDir, cardKeysFor(key).map((k) => ({ key: k, tags: [VOCAB_TAG] })), now);
  return { ...res, cards, addedCards: added };
}

/** 단어를 뺀다. 카드와 복습 기록은 남긴다. 있었으면 true */
export function removeWord(dataDir: string, key: string): Promise<boolean> {
  const k = validateVocabKey(key);
  return serial(dataDir, async () => {
    const words = await loadWords(dataDir);
    if (!words[k]) return false;
    delete words[k];
    await saveWords(dataDir, words);
    return true;
  });
}

/**
 * 글을 옮겼을 때 문맥의 글 id를 바꾼다(T2 훅, docs/06 §5.2). 바꾼 문맥 수를 돌려준다.
 * 앱 안 이동(폴더 API)과 Finder 이동 잇기(기록 sha1 짝짓기) 때 folders.ts가 부른다.
 */
export function rewriteContextIds(dataDir: string, map: IdMap): Promise<number> {
  return serial(dataDir, async () => {
    const words = await loadWords(dataDir);
    let n = 0;
    for (const w of Object.values(words)) {
      for (const c of w.contexts) {
        const to = map(c.textId);
        if (to !== undefined && to !== c.textId) {
          c.textId = to;
          n++;
        }
      }
    }
    if (n > 0) await saveWords(dataDir, words);
    return n;
  });
}
onTextIdsMoved(async (dataDir, map) => {
  await rewriteContextIds(dataDir, map);
});

/** 뜻·태그를 바꾼다. tags는 통째로 바꾼다. 없는 단어면 null */
export function updateWord(dataDir: string, key: string, patch: VocabPatch): Promise<VocabWord | null> {
  const k = validateVocabKey(key);
  return serial(dataDir, async () => {
    const words = await loadWords(dataDir);
    const cur = words[k];
    if (!cur) return null;
    const next: VocabWord = { ...cur };
    if (patch.meaning !== undefined) next.meaning = cleanMeaning(patch.meaning);
    if (patch.tags !== undefined) next.tags = validateTags(patch.tags);
    words[k] = next;
    await saveWords(dataDir, words);
    return next;
  });
}

export async function listWords(dataDir: string): Promise<VocabWord[]> {
  const words = await serial(dataDir, () => loadWords(dataDir));
  return Object.values(words).sort((a, b) => Date.parse(b.added) - Date.parse(a.added));
}

export async function getWord(dataDir: string, key: string): Promise<VocabWord | null> {
  const words = await serial(dataDir, () => loadWords(dataDir));
  return words[validateVocabKey(key)] ?? null;
}

/** 단어마다 카드 상태 */
export async function wordStates(dataDir: string, keys: string[], now = new Date()): Promise<Map<string, { mastery: number | null; due: boolean }>> {
  const byKey = new Map((await getCards(dataDir)).map((c) => [c.key, c]));
  return new Map(keys.map((k) => [k, cardState(cardKeysFor(k).map((ck) => byKey.get(ck)), now)]));
}

// ---- 글 색인 (나온 글·문장, 밑줄) ----

export type TextIndex = { id: string; title: string; sha1: string; t: LoadedText; idx: WordIndex };

/**
 * 서재의 모든 글 색인. 글을 다시 읽지 않도록 sha1로 기억한다(색인은 wordIndex.ts가 파일·메모리에 둔다).
 * 읽을 수 없는 글은 건너뛴다.
 */
const textMemo = new Map<string, { t: LoadedText; idx: WordIndex }>();
export async function allIndexes(textsDir: string, dataDir: string, provider: ReadingProvider): Promise<TextIndex[]> {
  let entries;
  try {
    entries = await scanTexts(textsDir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  const out: TextIndex[] = [];
  for (const en of entries) {
    if (!en.sha1) continue;
    const mk = `${dataDir}\0${en.id}\0${en.sha1}\0${provider.name}`;
    let hit = textMemo.get(mk);
    if (!hit) {
      try {
        const t = await readText(textsDir, en.id);
        hit = { t, idx: await loadIndex(dataDir, t, provider) };
      } catch {
        continue;
      }
      textMemo.set(mk, hit);
      if (textMemo.size > 500) textMemo.delete(textMemo.keys().next().value!);
    }
    out.push({ id: en.id, title: en.title, sha1: en.sha1, ...hit });
  }
  return out;
}

/** 단어장 단어의 글 안 자리. 위치는 색인과 같은 줄 표기 안 코드 포인트 위치 */
export type VocabMark = { line: number; start: number; end: number; key: string; due: boolean };

/** 글 하나에서 단어장 단어가 나온 자리(밑줄용). keys 순서와 무관하게 줄·위치 순 */
export function marksIn(idx: WordIndex, states: Map<string, { due: boolean }>): VocabMark[] {
  const out: VocabMark[] = [];
  idx.tokens.forEach((row, line) => {
    for (const [start, end, key] of row) {
      const s = states.get(key);
      if (s) out.push({ line, start, end, key, due: s.due });
    }
  });
  return out;
}

/** 나온 문장 한 줄 */
export type VocabSentence = { id: string; title: string; line: number; text: string; surfaces: string[]; saved: boolean };

/** 단어가 나온 문장들. 넣을 때의 문맥을 먼저, 그다음 서재의 글 순서대로. limit개까지 */
export function sentencesOf(w: VocabWord, texts: TextIndex[], limit = 50): VocabSentence[] {
  const out: VocabSentence[] = [];
  const seen = new Set<string>();
  const title = new Map(texts.map((x) => [x.id, x.title]));
  for (const c of w.contexts) {
    seen.add(`${c.textId}\0${c.line}`);
    out.push({ id: c.textId, title: title.get(c.textId) ?? c.textId, line: c.line, text: c.text, surfaces: [], saved: true });
  }
  for (const x of texts) {
    const info = x.idx.words[w.key];
    if (!info) continue;
    for (const line of info.lines) {
      if (out.length >= limit) return out;
      const k = `${x.id}\0${line}`;
      const l = x.t.doc.lines[line];
      if (!l) continue;
      const surfaces = [...new Set((x.idx.tokens[line] ?? []).filter((tk) => tk[2] === w.key).map((tk) => [...lineText(l)].slice(tk[0], tk[1]).join("")))];
      if (seen.has(k)) {
        const s = out.find((o) => o.id === x.id && o.line === line);
        if (s) s.surfaces = surfaces;
        continue;
      }
      seen.add(k);
      out.push({ id: x.id, title: x.title, line, text: lineText(l), surfaces, saved: false });
    }
  }
  return out;
}

/** 글 id의 그 줄 글자열. 읽을 수 없으면 null */
export async function lineOf(textsDir: string, textId: string, line: number): Promise<string | null> {
  try {
    const t = await readText(textsDir, textId);
    const l = t.doc.lines[line];
    return l ? lineText(l) : null;
  } catch {
    return null;
  }
}
