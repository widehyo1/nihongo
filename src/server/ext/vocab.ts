/**
 * 단어장 API (docs/06 §4.5, T17). 저장은 src/server/vocab.ts, 카드는 cards.ts.
 *   GET    /api/vocab[?text=<글id>][&tag=<태그>]  → { words: VocabItem[], tags: string[], texts: {id,title,count}[] }
 *   GET    /api/vocab/word?key=<기본형|읽기>       → { word: VocabItem, sentences: VocabSentence[] }
 *   POST   /api/vocab {key, meaning?, context?: {textId, line, text?}, tags?} → { word, created, cards, addedCards }
 *   PATCH  /api/vocab?key= {meaning?, tags?}        → { word }   (tags는 통째로 바꾼다)
 *   DELETE /api/vocab?key=                          → { removed }
 *   GET    /api/vocab/marks?id=<글id>               → { id, sha1, marks: VocabMark[] } (읽기 화면 밑줄)
 * VocabItem = VocabWord & { texts: 나온 글 수, mastery: 0..1|null, due: 복습 대상인가 }
 */
import type { Context } from "hono";
import { openDict } from "../dict/index.ts";
import { readText } from "../library.ts";
import { ValidationError } from "../store.ts";
import {
  type VocabWord, addWord, allIndexes, cleanMeaning, getWord, lineOf, listWords, marksIn, removeWord, sentencesOf, updateWord,
  validateAddInput, validateTags, validateVocabKey, wordStates,
} from "../vocab.ts";
import { loadIndex } from "../wordIndex.ts";
import type { Register } from "./context.ts";

export type VocabItem = VocabWord & { texts: number; mastery: number | null; due: boolean };

async function jsonBody(c: Context): Promise<Record<string, unknown>> {
  try {
    const b = (await c.req.json()) as unknown;
    if (b && typeof b === "object" && !Array.isArray(b)) return b as Record<string, unknown>;
  } catch {
    // 아래에서 오류
  }
  throw new ValidationError("JSON이 아닙니다");
}

function keyQuery(c: Context): string {
  return validateVocabKey(c.req.query("key"));
}

/** 사전에서 뜻 한 줄: 일한 → 일영 → 일일 순으로 첫 뜻풀이. 사전이 없으면 "" */
function meaningFrom(dataDir: string) {
  return (word: string, reading: string): string => {
    const dict = openDict(dataDir);
    if (!dict) return "";
    try {
      const r = dict.lookupWord(word, reading, { limit: 3 });
      for (const id of ["kowiki", "jmdict", "jawiki"]) {
        const sense = r.results.find((x) => x.source.id === id)?.entries[0]?.senses[0];
        if (sense) return sense;
      }
    } catch {
      // 뜻은 덤이다
    }
    return "";
  };
}

export const register: Register = (app, ctx) => {
  app.get("/api/vocab", async (c) => {
    const { textsDir, dataDir } = ctx.paths();
    const textQ = c.req.query("text") || null;
    const tagQ = c.req.query("tag") || null;
    const all = await listWords(dataDir);
    const states = await wordStates(dataDir, all.map((w) => w.key));
    const keys = new Set(all.map((w) => w.key));
    // 단어 → 나온 글 id들(색인), 글 → 단어장 단어 수
    const where = new Map<string, Set<string>>();
    const texts: { id: string; title: string; count: number }[] = [];
    for (const x of await allIndexes(textsDir, dataDir, await ctx.getProvider())) {
      let n = 0;
      for (const k of Object.keys(x.idx.words)) {
        if (!keys.has(k)) continue;
        n++;
        let s = where.get(k);
        if (!s) where.set(k, (s = new Set()));
        s.add(x.id);
      }
      if (n > 0) texts.push({ id: x.id, title: x.title, count: n });
    }
    // 넣은 문맥의 글도 '나온 글'로 센다(색인을 만들 수 없는 글 등)
    for (const w of all) for (const cx of w.contexts) {
      let s = where.get(w.key);
      if (!s) where.set(w.key, (s = new Set()));
      s.add(cx.textId);
    }
    const tags = [...new Set(all.flatMap((w) => w.tags))].sort();
    const words: VocabItem[] = all
      .filter((w) => !tagQ || w.tags.includes(tagQ))
      .filter((w) => !textQ || (where.get(w.key)?.has(textQ) ?? false))
      .map((w) => ({ ...w, texts: where.get(w.key)?.size ?? 0, mastery: null, due: false, ...states.get(w.key) }));
    return c.json({ words, tags, texts });
  });

  app.get("/api/vocab/word", async (c) => {
    const key = keyQuery(c);
    const { textsDir, dataDir } = ctx.paths();
    const w = await getWord(dataDir, key);
    if (!w) return c.json({ error: "단어장에 없는 단어입니다" }, 404);
    const texts = await allIndexes(textsDir, dataDir, await ctx.getProvider());
    const sentences = sentencesOf(w, texts);
    const n = new Set([...texts.filter((x) => x.idx.words[key]).map((x) => x.id), ...w.contexts.map((cx) => cx.textId)]).size;
    const st = (await wordStates(dataDir, [key])).get(key)!;
    const word: VocabItem = { ...w, texts: n, ...st };
    return c.json({ word, sentences });
  });

  app.post("/api/vocab", async (c) => {
    const input = validateAddInput(await jsonBody(c));
    const { textsDir, dataDir } = ctx.paths();
    const out = await addWord(dataDir, input, {
      lookupMeaning: meaningFrom(dataDir),
      lineOf: (id, line) => lineOf(textsDir, id, line),
    });
    return c.json(out, out.created ? 201 : 200);
  });

  app.patch("/api/vocab", async (c) => {
    const key = keyQuery(c);
    const body = await jsonBody(c);
    const patch: { meaning?: string; tags?: string[] } = {};
    if (body.meaning !== undefined) patch.meaning = cleanMeaning(body.meaning);
    if (body.tags !== undefined) patch.tags = validateTags(body.tags);
    const word = await updateWord(ctx.paths().dataDir, key, patch);
    if (!word) return c.json({ error: "단어장에 없는 단어입니다" }, 404);
    return c.json({ word });
  });

  app.delete("/api/vocab", async (c) => {
    const key = keyQuery(c);
    return c.json({ removed: await removeWord(ctx.paths().dataDir, key) });
  });

  app.get("/api/vocab/marks", async (c) => {
    const id = c.req.query("id");
    if (!id) throw new ValidationError("id가 없습니다");
    const { textsDir, dataDir } = ctx.paths();
    const t = await readText(textsDir, id);
    const all = await listWords(dataDir);
    if (all.length === 0) return c.json({ id, sha1: t.sha1, marks: [] });
    const idx = await loadIndex(dataDir, t, await ctx.getProvider());
    const states = await wordStates(dataDir, all.map((w) => w.key));
    return c.json({ id, sha1: t.sha1, marks: marksIn(idx, states) });
  });
};
