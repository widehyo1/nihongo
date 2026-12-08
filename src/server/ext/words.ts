/**
 * 단어 API (docs/06 §4.3, §5.2 — T10, T11, T12). 글 id는 쿼리 ?id= 로 받는다.
 *
 * T10 단어 색인
 *   GET /api/words?id=<글id>[&content=1]          → { id, sha1, words: WordInfo[] } (나온 순서)
 *   GET /api/words/at?id=&line=&offset=            → { id, sha1, line, word: WordInfo & {start,end} | null }
 *   GET /api/words/where?key=<기본형|읽기>          → { key, texts: WordPlace[] }
 * T11 사용자 읽기 사전
 *   GET /api/words/user-readings                   → { entries: {표기: 읽기}, hash }
 *   PUT /api/words/user-readings {surface, reading|null} → { entries, hash }
 * T12 같은 단어 한 번에 고치기
 *   GET  /api/words/same?id=&line=&start=&end=      → { surface, matches: {line,start,end,reading}[] } (주어진 범위는 빼고)
 *   POST /api/words/same?id= {sha1,line,start,end,reading} → { id, title, sha1, lines, changed }
 * line·start·end는 PUT /api/texts/:id/reading과 같은 기본 줄 Segment 범위(span)다.
 */
import type { Context } from "hono";
import { readText } from "../library.ts";
import { findSameRanges, linesForClient, saveEdits, upsertEdit, validateReading } from "../readingEdits.ts";
import { ValidationError } from "../store.ts";
import { loadUserDict, setUserReading, toObject, validateSurface } from "../userReadings.ts";
import { isContentPos, loadIndex, wordAt, wordsWhere } from "../wordIndex.ts";
import type { Register } from "./context.ts";

const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);

function intQuery(c: Context, name: string): number {
  const raw = c.req.query(name);
  const n = raw === undefined || raw === "" ? NaN : Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new ValidationError(`${name}가 잘못되었습니다`);
  return n;
}

function idQuery(c: Context): string {
  const id = c.req.query("id");
  if (!id) throw new ValidationError("id가 없습니다");
  return id;
}

async function jsonBody(c: Context): Promise<Record<string, unknown>> {
  try {
    const b = (await c.req.json()) as unknown;
    if (b && typeof b === "object" && !Array.isArray(b)) return b as Record<string, unknown>;
  } catch {
    // 아래에서 오류
  }
  throw new ValidationError("JSON이 아닙니다");
}

export const register: Register = (app, ctx) => {
  app.get("/api/words", async (c) => {
    const id = idQuery(c);
    const { textsDir, dataDir } = ctx.paths();
    const t = await readText(textsDir, id);
    const idx = await loadIndex(dataDir, t, await ctx.getProvider());
    let words = Object.values(idx.words);
    if (c.req.query("content") === "1") words = words.filter((w) => isContentPos(w.pos));
    return c.json({ id, sha1: t.sha1, words });
  });

  app.get("/api/words/at", async (c) => {
    const id = idQuery(c);
    const line = intQuery(c, "line");
    const offset = intQuery(c, "offset");
    const { textsDir, dataDir } = ctx.paths();
    const t = await readText(textsDir, id);
    if (line >= t.doc.lines.length) throw new ValidationError("줄 번호가 잘못되었습니다");
    const idx = await loadIndex(dataDir, t, await ctx.getProvider());
    return c.json({ id, sha1: t.sha1, line, word: wordAt(idx, line, offset) });
  });

  app.get("/api/words/where", async (c) => {
    const key = c.req.query("key");
    if (!key || !key.includes("|")) throw new ValidationError("key는 '기본형|읽기' 모양이어야 합니다");
    const { textsDir, dataDir } = ctx.paths();
    return c.json({ key, texts: await wordsWhere(textsDir, dataDir, await ctx.getProvider(), key) });
  });

  app.get("/api/words/user-readings", async (c) => {
    const dict = await loadUserDict(ctx.paths().dataDir);
    return c.json({ entries: toObject(dict), hash: dict.hash });
  });

  app.put("/api/words/user-readings", async (c) => {
    const body = await jsonBody(c);
    const surface = validateSurface(body.surface);
    const reading = body.reading === null ? null : validateReading(body.reading);
    const dict = await setUserReading(ctx.paths().dataDir, surface, reading);
    return c.json({ entries: toObject(dict), hash: dict.hash });
  });

  /** 범위 검사 후 같은 단어 범위를 찾는다. */
  async function same(id: string, line: unknown, start: unknown, end: unknown) {
    const { textsDir, dataDir } = ctx.paths();
    const t = await readText(textsDir, id);
    const client = await linesForClient(t, dataDir, ctx.getProvider);
    const { base } = client;
    if (!isInt(line) || !isInt(start) || !isInt(end) || line < 0 || line >= base.length) {
      throw new ValidationError("줄·범위가 잘못되었습니다");
    }
    if (start < 0 || end > base[line]!.segments.length || start >= end) throw new ValidationError("범위가 잘못되었습니다");
    return { t, dataDir, ...client, ...findSameRanges(base, line, start, end) };
  }

  app.get("/api/words/same", async (c) => {
    const id = idQuery(c);
    const line = intQuery(c, "line");
    const start = intQuery(c, "start");
    const end = intQuery(c, "end");
    const { surface, ranges, lines } = await same(id, line, start, end);
    // 지금 보이는 읽기: 편집을 적용한 줄에서 범위 안의 Segment 읽기를 잇는다.
    const matches = ranges
      .filter((r) => !(r.line === line && r.start === start && r.end === end))
      .map((r) => {
        const segs = lines[r.line]!.segments.filter((s) => s.span && s.span[0] >= r.start && s.span[1] <= r.end);
        return { ...r, reading: segs.map((s) => s.reading || s.surface).join("") };
      });
    return c.json({ surface, matches });
  });

  app.post("/api/words/same", async (c) => {
    const id = idQuery(c);
    const body = await jsonBody(c);
    const { t, dataDir, key, edits, ranges } = await same(id, body.line, body.start, body.end);
    if (body.sha1 !== t.sha1) return c.json({ error: "글이 바뀌었습니다. 다시 열어 주세요" }, 409);
    const reading = validateReading(body.reading);
    let next = edits;
    for (const r of ranges) next = upsertEdit(next, { ...r, reading });
    await saveEdits(dataDir, t.sha1, key, next);
    const after = await linesForClient(t, dataDir, ctx.getProvider);
    return c.json({ id, title: t.doc.title, sha1: t.sha1, lines: after.lines, changed: ranges.length });
  });
};
