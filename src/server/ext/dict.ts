/**
 * 사전 API (docs/06 §4.4, §6.3 — T13, docs/05 §6 한자 격자·카드). 사전은 <dataDir>/dict/dict.sqlite(T9).
 *
 *   GET  /api/dict/status                         → { ready, hint, meta?, counts?, kanji? }
 *   GET  /api/dict/word?word=&reading=[&texts=0]  → WordLookup & { key, pos, texts: WordPlace[] }
 *   GET  /api/dict/kanji?char=                    → { kanji, source, mastery, words, sentences }
 *   POST /api/dict/split {texts: string[]}        → { tokens: SplitToken[][] } (뜻풀이 속 단어 이어 찾기, 06 §6.3-2)
 *   GET  /api/kanji                               → { source, kanji: KanjiSummary[] } (2136자, 한검 급수 내림차순)
 *
 *   GET  /api/dict/install                        → InstallState (앱 안 사전 내려받기의 진행)
 *   POST /api/dict/install                        → 내려받기 시작(이미 돌고 있으면 그대로). 202 InstallState
 *   POST /api/dict/kanji/import                   → 상용한자 zip/xlsx 업로드(multipart "file"). { ok, count, meta }
 *
 * 사전 파일이 없으면 503 { error, hint, needImport: true } — 화면은 [사전 내려받기] 버튼을 보인다(05 §2.4).
 * 숙련도(mastery)는 T16 카드에서 구한다. 그 글자가 든 카드가 없으면 null(화면은 회색).
 */
import type { Context } from "hono";
import type { Card } from "../../core/srs.ts";
import { parseKey } from "../../core/srs.ts";
import { getCards } from "../cards.ts";
import { type Dict, IMPORT_HINT, type KanjiRow, SOURCES, createInstaller, importKanjiBytes, openDict, toHiragana } from "../dict/index.ts";
import { NotFoundError, readText, scanTexts } from "../library.ts";
import { ValidationError } from "../store.ts";
import { type WordPlace, analyzeText, lineText, wordKey, wordsWhere } from "../wordIndex.ts";
import type { Register } from "./context.ts";

export type KanjiSummary = Pick<KanjiRow, "char" | "korean" | "hunum" | "eum" | "kanken" | "grade"> & { mastery: number | null };
export type KanjiSentence = { id: string; title: string; line: number; text: string };
export type SplitToken = { surface: string; basic: string; reading: string; pos: string; key: string; start: number; end: number };

/** 사전 없음 안내(05 §2.4) */
export const MISSING_MESSAGE = "사전이 없습니다. 사전을 먼저 내려받으세요";

const SENTENCE_MAX = 5;
const WORDS_MAX = 12;
/** 이 간격(일)에 이르면 숙련도 1 */
const MASTERED_DAYS = 21;

function missing(c: Context) {
  return c.json({ error: MISSING_MESSAGE, hint: IMPORT_HINT, needImport: true }, 503);
}

const oneChar = (v: string | undefined): string => {
  const s = (v ?? "").trim();
  if ([...s].length !== 1 || !/\p{Script=Han}/u.test(s)) throw new ValidationError("char는 한자 한 글자입니다");
  return s;
};

/** 카드 하나의 숙련도 0..1. 답한 적 없으면 0 */
export const cardMastery = (c: Card) => (c.last === undefined ? 0 : Math.min(1, c.interval / MASTERED_DAYS));

/** 글자 → 그 글자가 든 카드(hunum:字, 단어 카드의 표기)의 숙련도 평균 (05 §3.1) */
export function masteryByChar(cards: Card[]): Map<string, number> {
  const sum = new Map<string, { s: number; n: number }>();
  for (const c of cards) {
    const p = parseKey(c.key);
    if (!p) continue;
    const chars = new Set(p.kind === "hunum" ? [p.char] : [...p.surface].filter((x) => /\p{Script=Han}/u.test(x)));
    const m = cardMastery(c);
    for (const ch of chars) {
      const v = sum.get(ch) ?? { s: 0, n: 0 };
      v.s += m;
      v.n += 1;
      sum.set(ch, v);
    }
  }
  return new Map([...sum].map(([k, v]) => [k, v.s / v.n]));
}

/** 카드 파일이 깨졌어도 사전은 보여야 하므로 빈 목록으로 넘어간다 */
async function safeCards(dataDir: string): Promise<Card[]> {
  try {
    return await getCards(dataDir);
  } catch {
    return [];
  }
}

/** 글 id·sha1 → 줄 글자열. sha1이 같으면 다시 읽지 않는다 */
const lineMemo = new Map<string, { sha1: string; title: string; lines: string[] }>();

/** 그 한자가 나온 내 글의 줄(05 §3.2, 최대 n개) */
export async function sentencesWith(textsDir: string, char: string, n = SENTENCE_MAX): Promise<KanjiSentence[]> {
  let entries;
  try {
    entries = await scanTexts(textsDir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  const out: KanjiSentence[] = [];
  for (const en of entries) {
    if (!en.sha1) continue;
    const mk = `${textsDir}\0${en.id}`;
    let m = lineMemo.get(mk);
    if (!m || m.sha1 !== en.sha1) {
      try {
        const t = await readText(textsDir, en.id);
        m = { sha1: t.sha1, title: en.title, lines: t.doc.lines.map(lineText) };
        lineMemo.set(mk, m);
      } catch {
        continue;
      }
    }
    for (let i = 0; i < m.lines.length && out.length < n; i++) {
      if (m.lines[i]!.includes(char)) out.push({ id: en.id, title: m.title, line: i, text: m.lines[i]! });
    }
    if (out.length >= n) break;
  }
  return out;
}

export const register: Register = (app, ctx) => {
  const dict = (): Dict | null => openDict(ctx.paths().dataDir);

  const installer = createInstaller({ fetch: ctx.dictFetch });

  app.get("/api/dict/status", (c) => {
    const install = installer.status();
    const d = dict();
    if (!d) return c.json({ ready: false, hint: IMPORT_HINT, error: MISSING_MESSAGE, install });
    return c.json({ ready: true, hint: IMPORT_HINT, ...d.status(), install });
  });

  app.get("/api/dict/install", (c) => c.json(installer.status()));
  app.post("/api/dict/install", (c) => {
    // 끝나기를 기다리지 않는다. 화면이 GET으로 진행을 묻는다
    void installer.start(ctx.paths().dataDir);
    return c.json(installer.status(), 202);
  });

  app.post("/api/dict/kanji/import", async (c) => {
    if (installer.status().state === "running") {
      return c.json({ error: "사전을 내려받는 중입니다. 끝난 뒤 다시 시도하세요" }, 409);
    }
    let form: FormData;
    try {
      form = await c.req.formData();
    } catch {
      throw new ValidationError("파일을 보낼 수 없습니다");
    }
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) throw new ValidationError("상용한자 zip 또는 xlsx 파일을 선택하세요");
    if (file.size > 20 * 1024 * 1024) throw new ValidationError("파일이 너무 큽니다 (20MB 이하)");
    const bytes = new Uint8Array(await file.arrayBuffer());
    let meta;
    try {
      meta = importKanjiBytes(ctx.paths().dataDir, bytes, file.name);
    } catch (e) {
      throw new ValidationError(e instanceof Error ? e.message : "상용한자 파일을 읽지 못했습니다");
    }
    return c.json({ ok: true, count: meta.count, meta });
  });

  app.get("/api/dict/word", async (c) => {
    const word = (c.req.query("word") ?? "").trim();
    if (!word || [...word].length > 64) throw new ValidationError("word가 없거나 너무 깁니다");
    const d = dict();
    if (!d) return missing(c);
    const provider = await ctx.getProvider();
    let reading = c.req.query("reading")?.trim() ? toHiragana(c.req.query("reading")!.trim()) : null;
    // 읽기·품사가 없으면 kuromoji로 단어 하나인지 보고 채운다
    const toks = analyzeText(word, provider);
    const one = toks.length === 1 && toks[0]!.surface === word ? toks[0]! : null;
    if (!reading && one && one.basic === word && one.reading) reading = one.reading;
    const r = d.lookupWord(word, reading);
    const pos = one?.pos ?? r.results.flatMap((x) => x.entries)[0]?.pos ?? "";
    const key = reading ? wordKey(word, reading) : null;
    let texts: WordPlace[] = [];
    if (key && c.req.query("texts") !== "0") {
      const { textsDir, dataDir } = ctx.paths();
      texts = await wordsWhere(textsDir, dataDir, provider, key);
    }
    return c.json({ ...r, key, pos, texts });
  });

  app.get("/api/dict/kanji", async (c) => {
    const char = oneChar(c.req.query("char"));
    const d = dict();
    if (!d) return missing(c);
    const k = d.lookupKanji(char);
    if (!k) throw new NotFoundError(`상용한자표에 없는 글자 ${char}`);
    const { textsDir, dataDir } = ctx.paths();
    const mastery = masteryByChar(await safeCards(dataDir)).get(char) ?? null;
    return c.json({
      kanji: k,
      source: SOURCES.kanji,
      wordsSource: SOURCES.jmdict,
      mastery,
      words: d.wordsWithKanji(char, WORDS_MAX),
      sentences: await sentencesWith(textsDir, char),
    });
  });

  app.post("/api/dict/split", async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      throw new ValidationError("JSON이 아닙니다");
    }
    const texts = (body as { texts?: unknown } | null)?.texts;
    if (!Array.isArray(texts) || texts.length > 200 || !texts.every((t) => typeof t === "string" && t.length <= 2000)) {
      throw new ValidationError("texts는 2000자 이하 문자열 200개 이하의 목록입니다");
    }
    const provider = await ctx.getProvider();
    const tokens: SplitToken[][] = (texts as string[]).map((t) =>
      analyzeText(t, provider).map((w) => ({ surface: w.surface, basic: w.basic, reading: w.reading, pos: w.pos, key: w.key, start: w.start, end: w.end })),
    );
    return c.json({ tokens });
  });

  app.get("/api/kanji", async (c) => {
    const d = dict();
    if (!d) return missing(c);
    const mastery = masteryByChar(await safeCards(ctx.paths().dataDir));
    const kanji: KanjiSummary[] = d.listKanji().map((k) => ({
      char: k.char, korean: k.korean, hunum: k.hunum, eum: k.eum, kanken: k.kanken, grade: k.grade,
      mastery: mastery.get(k.char) ?? null,
    }));
    return c.json({ source: SOURCES.kanji, kanji });
  });
};
