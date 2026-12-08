/**
 * 카드·간격 반복 API와 덱 (docs/05 §3~§6, docs/06 §9-4, T16·T18).
 *   POST /api/study/cards   {cards: [{key, tags?}]} 또는 {keys: [..], tags?} → {added, cards}
 *   GET  /api/study/cards?keys=a,b  (keys 없으면 전부) → {cards}
 *   POST /api/study/review  {key, result, ms, typed, tags?} → 갱신된 카드 (tags를 주면 먼저 카드에 넣는다)
 *   GET  /api/study/due?n=20&deck=due → {deck, cards}
 *   GET  /api/study/next?n=20&deck=due → StudyNext (문제 목록, 05 §6)
 * 덱은 아래 decks 표에 이름(':' 앞부분)으로 더한다.
 *   due, tag:<태그>, vocab, missed, text:<글 id>, kanken:<급>, grade:<학년>
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Hono } from "hono";
import { type QuizData, type QuizKanji, type Question, buildQuestion, isStudyWord, seededRng, shuffle } from "../../core/quiz.ts";
import { type Card, isDue, isNew, newCard, parseKey } from "../../core/srs.ts";
import {
  type AddInput, type DueOptions, addCards, dayStart, due, firstReviewedSince, getCards, readReviews, review,
  validateAdd, validateReview,
} from "../cards.ts";
import { type Dict, IMPORT_HINT, openDict } from "../dict/index.ts";
import { readText } from "../library.ts";
import { ValidationError } from "../store.ts";
import { isContentPos, loadIndex } from "../wordIndex.ts";
import type { ExtContext, Register } from "./context.ts";
import { vocabCardKeys } from "../vocab.ts";

export { addCards, due, getCards, readReviews, review } from "../cards.ts";

/** 덱 하나가 카드를 고르는 방법. arg는 'text:<글 id>'의 '<글 id>' 부분(없으면 ""). */
export type Deck = (q: { arg: string; n: number; now: Date; dataDir: string; ctx: ExtContext }) => Promise<Card[]>;

/** 하루 새 카드 수(05 §9-2). kanken·grade 덱에 쓴다 */
export const NEW_PER_DAY = 10;
/** missed 덱이 보는 기간(일) */
export const MISSED_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

// ---- 사전 도우미 ----

/** 상용한자 표(사전마다 한 번 읽어 둔다). 사전이 없으면 빈 표 */
const kanjiTables = new WeakMap<Dict, Map<string, QuizKanji>>();
function kanjiTable(dict: Dict | null): Map<string, QuizKanji> {
  if (!dict) return new Map();
  let t = kanjiTables.get(dict);
  if (!t) {
    t = new Map(dict.listKanji().map((k) => [k.char, { char: k.char, hunum: k.hunum, on: k.on, kun: k.kun, kanken: k.kanken, grade: k.grade }]));
    kanjiTables.set(dict, t);
  }
  return t;
}

const KANJI_RE = /[\p{Script=Han}々〆ヶ]/u;

/** 단어 뜻 한 줄: 일영(JMdict) → 일한 → 일일 순. 고르기 지문의 말을 맞추려고 일영을 먼저 쓴다 */
function meaningOf(dict: Dict, surface: string, reading: string): string {
  const r = dict.lookupWord(surface, reading, { limit: 3 });
  for (const id of ["jmdict", "kowiki", "jawiki"]) {
    const e = r.results.find((x) => x.source.id === id)?.entries[0];
    if (e && e.senses[0]) return e.senses[0];
  }
  return "";
}

/** 사전에 있는 단어인가(어느 사전이든) */
const inDict = (dict: Dict, surface: string, reading: string) =>
  dict.lookupWord(surface, reading, { limit: 1 }).results.some((x) => x.entries.length > 0);

// ---- 덱 ----

/** 시기가 된(저장된) 카드를 먼저, 남는 자리에 후보의 새 카드를 newLimit까지. 후보 순서를 지킨다 */
async function mixDeck(
  dataDir: string,
  q: { n: number; now: Date; tag: string; newLimit?: number },
  candidates: Iterable<string>,
  accept: (key: string) => boolean = () => true,
): Promise<Card[]> {
  const old = await due(dataDir, { n: q.n, now: q.now, filter: (c) => !isNew(c) && (c.tags?.includes(q.tag) ?? false) });
  const stored = new Map((await getCards(dataDir)).map((c) => [c.key, c]));
  const out = [...old];
  const seen = new Set(out.map((c) => c.key));
  let room = Math.min(q.n - out.length, q.newLimit ?? Infinity);
  for (const key of candidates) {
    if (room <= 0) break;
    if (seen.has(key)) continue;
    seen.add(key);
    const cur = stored.get(key);
    if (cur && !(isNew(cur) && isDue(cur, q.now))) continue; // 배운 카드는 시기가 될 때만(위에서)
    if (!accept(key)) continue;
    out.push(cur ?? newCard(key, q.now, [q.tag]));
    room--;
  }
  return out;
}

/** 오늘 이 태그로 새로 배운 카드 수 */
async function newToday(dataDir: string, tag: string, now: Date): Promise<number> {
  const keys = await firstReviewedSince(dataDir, dayStart(now));
  if (keys.length === 0) return 0;
  return (await getCards(dataDir, keys)).filter((c) => c.tags?.includes(tag)).length;
}

/** 'kanken:6' 'kanken:준2' 'kanken:2.5' → 6, 2.5 */
export function parseKanken(arg: string): number {
  const t = arg.replace(/급$/, "").trim();
  const v = t.startsWith("준") ? Number(t.slice(1)) + 0.5 : Number(t);
  if (!Number.isFinite(v) || v < 2 || v > 10 || (v * 2) % 1 !== 0) throw new ValidationError(`한검 급수가 잘못되었습니다: ${arg}`);
  return v;
}

/** 'grade:3' → 3. 중학교는 7 */
export function parseGrade(arg: string): number {
  const v = Number(arg);
  if (!Number.isInteger(v) || v < 1 || v > 7) throw new ValidationError(`학년은 1~7입니다(중학교 7): ${arg}`);
  return v;
}

/** 범위 덱(kanken·grade): 그 범위 한자의 hunum 카드. 새 카드는 하루 NEW_PER_DAY개까지 */
async function rangeDeck(tag: string, pick: (k: QuizKanji) => boolean, q: Parameters<Deck>[0]): Promise<Card[]> {
  const dict = openDict(q.dataDir);
  const table = kanjiTable(dict);
  const limit = Math.max(0, NEW_PER_DAY - (await newToday(q.dataDir, tag, q.now)));
  const chars = [...table.values()].filter(pick).map((k) => `hunum:${k.char}`);
  return mixDeck(q.dataDir, { n: q.n, now: q.now, tag, newLimit: limit }, chars);
}

/**
 * text:<글 id> 덱(05 §3.2 예습). 그 글의 내용어 중 한자가 든 단어(사전에 있는 것)의 read 카드와,
 * 그 단어의 한자(상용한자)의 hunum 카드를 나온 순서로. T10 단어 색인을 쓴다. 사전이 없으면 단어를 거르지 않는다.
 */
async function textDeck(q: Parameters<Deck>[0]): Promise<Card[]> {
  if (!q.arg) throw new ValidationError("text 덱에는 글 id가 필요합니다 (text:<글 id>)");
  const { textsDir } = q.ctx.paths();
  const t = await readText(textsDir, q.arg);
  const idx = await loadIndex(q.dataDir, t, await q.ctx.getProvider());
  const dict = openDict(q.dataDir);
  const table = kanjiTable(dict);
  const keys: string[] = [];
  const word = new Map<string, { surface: string; reading: string }>();
  for (const w of Object.values(idx.words)) {
    if (!isContentPos(w.pos) || !/^[ぁ-ゖー]+$/u.test(w.reading) || !isStudyWord(w.basic, table)) continue;
    const key = `read:${w.basic}|${w.reading}`;
    keys.push(key);
    word.set(key, { surface: w.basic, reading: w.reading });
    for (const c of w.basic) if (KANJI_RE.test(c) && table.has(c)) keys.push(`hunum:${c}`);
  }
  const accept = (key: string) => {
    const w = word.get(key);
    return !w || !dict || inDict(dict, w.surface, w.reading);
  };
  return mixDeck(q.dataDir, { n: q.n, now: q.now, tag: `text:${q.arg}` }, keys, accept);
}

/** missed 덱: 최근 MISSED_DAYS일 안에 틀린 카드(가장 최근에 틀린 것부터)와 'missed' 태그 카드. 복습 시기와 상관없이 */
async function missedDeck(q: Parameters<Deck>[0]): Promise<Card[]> {
  const since = new Date(q.now.getTime() - MISSED_DAYS * DAY_MS).toISOString();
  const last = new Map<string, number>();
  for (const l of await readReviews(q.dataDir, since)) if (l.result === 0) last.set(l.key, Date.parse(l.ts));
  const all = await getCards(q.dataDir);
  for (const c of all) if (c.tags?.includes("missed") && !last.has(c.key)) last.set(c.key, Date.parse(c.last ?? c.added));
  const byKey = new Map(all.map((c) => [c.key, c]));
  return [...last]
    .sort((a, b) => b[1] - a[1])
    .map(([k]) => byKey.get(k))
    .filter((c): c is Card => c !== undefined)
    .slice(0, q.n);
}

/** 덱 표. 뒤 작업이 여기에 줄을 더한다. */
export const decks: Record<string, Deck> = {
  /** 시기가 된 카드 전부(기본) */
  due: ({ n, now, dataDir }) => due(dataDir, { n, now }),
  /** 태그가 붙은 카드 중 시기가 된 것. 'tag:vocab' */
  tag: ({ arg, n, now, dataDir }) => due(dataDir, { n, now, filter: (c) => c.tags?.includes(arg) ?? false }),
  /** 단어장 카드(태그 'vocab', T17) 중 시기가 된 것 */
  // 단어를 빼도 카드 태그는 남으므로 지금 단어장에 있는 단어의 카드로 좁힌다
  vocab: async ({ n, now, dataDir }) => {
    const keys = await vocabCardKeys(dataDir);
    return due(dataDir, { n, now, filter: (c) => (c.tags?.includes("vocab") ?? false) && keys.has(c.key) });
  },
  missed: missedDeck,
  text: textDeck,
  /** 태그는 급수 수로 맞춘다(준2급 → 'kanken:2.5') */
  kanken: async (q) => {
    const lv = parseKanken(q.arg);
    return rangeDeck(`kanken:${lv}`, (k) => k.kanken === lv, q);
  },
  grade: async (q) => {
    const g = parseGrade(q.arg);
    return rangeDeck(`grade:${g}`, (k) => k.grade === g, q);
  },
};

/** 'text:天気.txt' → 덱 함수와 인자. 모르는 덱이면 ValidationError. */
export function resolveDeck(spec: string): { deck: Deck; arg: string } {
  const i = spec.indexOf(":");
  const name = i < 0 ? spec : spec.slice(0, i);
  const arg = i < 0 ? "" : spec.slice(i + 1);
  const deck = Object.hasOwn(decks, name) ? decks[name] : undefined;
  if (!deck) throw new ValidationError(`모르는 덱입니다: ${spec}`);
  return { deck, arg };
}

// ---- 문제 ----

/** 사전이 있어야 하는 덱 */
const NEEDS_DICT = new Set(["text", "kanken", "grade"]);

export type StudyNext = {
  deck: string;
  questions: Question[];
  /** 평소 kpm(최근 연습 기록의 중앙값). 0이면 모름 → 늦음 판정을 하지 않는다(05 §4) */
  usualKpm: { romaji: number; ime: number };
  /** 사전 파일이 있는가 */
  dict: boolean;
  /** 사전이 없을 때 가져오기 명령 */
  hint: string | null;
  /** 문제로 만들지 못하고 뺀 카드 수(사전에 뜻·훈음이 없음) */
  skipped: number;
};

/** 연습 기록(results.jsonl)의 최근 kpm 중앙값을 입력 방식별로 */
export async function usualKpm(dataDir: string, recent = 30): Promise<{ romaji: number; ime: number }> {
  let raw = "";
  try {
    raw = await readFile(join(dataDir, "results.jsonl"), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  const by: Record<"romaji" | "ime", number[]> = { romaji: [], ime: [] };
  for (const line of raw.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const r = JSON.parse(line) as { input?: unknown; kpm?: unknown; lines_done?: unknown };
      if ((r.input === "romaji" || r.input === "ime") && typeof r.kpm === "number" && r.kpm > 0 && (r.lines_done as number) > 0) by[r.input].push(r.kpm);
    } catch {
      // 손상된 줄은 건너뛴다
    }
  }
  const median = (xs: number[]) => {
    const a = xs.slice(-recent).sort((x, y) => x - y);
    if (a.length === 0) return 0;
    const m = Math.floor(a.length / 2);
    return Math.round(a.length % 2 ? a[m]! : (a[m - 1]! + a[m]!) / 2);
  };
  return { romaji: median(by.romaji), ime: median(by.ime) };
}

/** 카드 → 문제. 저장 안 된 카드(덱이 즉석으로 만든 것)는 tags를 실어 답할 때 함께 저장하게 한다 */
export async function buildStudyQuestions(dataDir: string, cards: Card[], rng = seededRng(Date.now())): Promise<{ questions: Question[]; skipped: number }> {
  const dict = openDict(dataDir);
  const kanji = kanjiTable(dict);
  const stored = new Set((await getCards(dataDir, cards.map((c) => c.key))).map((c) => c.key));
  const questions: Question[] = [];
  let skipped = 0;
  for (const card of cards) {
    const p = parseKey(card.key);
    const meanings = new Map<string, string>();
    let meaningPool: string[] | undefined;
    if (p && p.kind !== "hunum" && dict) {
      const m = meaningOf(dict, p.surface, p.reading);
      if (m) meanings.set(`${p.surface}|${p.reading}`, m);
      if (p.kind === "meaning") {
        // 오답: 같은 한자가 든 다른 단어의 뜻(헷갈리기 쉬운 것), 모자라면 덱의 다른 단어 뜻
        const pool = new Set<string>();
        for (const c of new Set(p.surface)) {
          if (!KANJI_RE.test(c)) continue;
          for (const e of dict.wordsWithKanji(c, 12)) if (e.word !== p.surface && e.senses[0]) pool.add(e.senses[0]);
        }
        for (const other of cards) {
          const o = parseKey(other.key);
          if (o && o.kind !== "hunum" && o.surface !== p.surface) {
            const om = meaningOf(dict, o.surface, o.reading);
            if (om) pool.add(om);
          }
          if (pool.size >= 12) break;
        }
        meaningPool = [...pool];
      }
    }
    const data: QuizData = { kanji, meanings, meaningPool };
    const isStored = stored.has(card.key);
    const q = buildQuestion(card, data, rng, { stored: isStored, tags: isStored ? undefined : card.tags });
    if (q) questions.push(q);
    else skipped++;
  }
  return { questions, skipped };
}

// ---- 라우트 ----

const parseN = (v: string | undefined, def = 20) => {
  if (v === undefined || v === "") return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 1000) throw new ValidationError("n은 1~1000 사이의 정수입니다");
  return n;
};

async function jsonBody(c: { req: { json(): Promise<unknown> } }): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new ValidationError("JSON이 아닙니다");
  }
}

export const register: Register = (app: Hono, ctx: ExtContext) => {
  app.post("/api/study/cards", async (c) => {
    const body = await jsonBody(c);
    let items: AddInput[];
    if (typeof body === "object" && body !== null && Array.isArray((body as { cards?: unknown }).cards)) {
      items = (body as { cards: unknown[] }).cards.map(validateAdd);
    } else if (typeof body === "object" && body !== null && Array.isArray((body as { keys?: unknown }).keys)) {
      const b = body as { keys: unknown[]; tags?: unknown };
      items = b.keys.map((key) => validateAdd({ key, tags: b.tags }));
    } else {
      throw new ValidationError("cards 또는 keys 목록이 필요합니다");
    }
    return c.json(await addCards(ctx.paths().dataDir, items));
  });

  app.get("/api/study/cards", async (c) => {
    const raw = c.req.queries("keys");
    const keys = raw?.flatMap((s) => s.split(",")).filter((s) => s !== "");
    return c.json({ cards: await getCards(ctx.paths().dataDir, keys) });
  });

  app.post("/api/study/review", async (c) => {
    const body = await jsonBody(c);
    const r = validateReview(body);
    const dataDir = ctx.paths().dataDir;
    // 덱이 즉석으로 만든 카드: 덱 태그와 함께 먼저 넣는다
    const tags = (body as { tags?: unknown }).tags;
    if (tags !== undefined) {
      const add = validateAdd({ key: r.key, tags });
      if (add.tags && add.tags.length > 0) await addCards(dataDir, [add]);
    }
    return c.json(await review(dataDir, r));
  });

  app.get("/api/study/due", async (c) => {
    const spec = c.req.query("deck") || "due";
    const { deck, arg } = resolveDeck(spec);
    const cards = await deck({ arg, n: parseN(c.req.query("n")), now: new Date(), dataDir: ctx.paths().dataDir, ctx });
    return c.json({ deck: spec, cards });
  });

  app.get("/api/study/next", async (c) => {
    const spec = c.req.query("deck") || "due";
    const { deck, arg } = resolveDeck(spec);
    const dataDir = ctx.paths().dataDir;
    const name = spec.split(":")[0]!;
    const hasDict = openDict(dataDir) !== null;
    const seed = c.req.query("seed");
    const rng = seededRng(seed !== undefined && seed !== "" ? Number(seed) || 0 : Date.now());
    let cards: Card[] = [];
    if (hasDict || !NEEDS_DICT.has(name) || name === "text") {
      cards = await deck({ arg, n: parseN(c.req.query("n")), now: new Date(), dataDir, ctx });
    }
    const { questions, skipped } = await buildStudyQuestions(dataDir, cards, rng);
    const body: StudyNext = {
      deck: spec,
      questions: shuffle(questions, rng),
      usualKpm: await usualKpm(dataDir),
      dict: hasDict,
      hint: hasDict ? null : IMPORT_HINT,
      skipped,
    };
    return c.json(body);
  });
};

export type { DueOptions };
