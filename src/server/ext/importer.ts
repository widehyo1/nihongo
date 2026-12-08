/**
 * 가져오기 API (docs/06 §4.2, §10 T7). 검색 → 미리보기 → 저장.
 * - 저장 위치 기본 vocaloid/<P명>/<곡명>.txt (§9 결정 5). 파일 이름에 못 쓰는 글자는 전각으로 바꾼다.
 * - 이미 있으면 덮어쓰지 않고 409.
 * - 저장한 뒤 dataDir/meta/<sha1>.json 에 출처를 남긴다(meta.ts).
 *
 * GET  /api/import/search?q=…&types=Original|all&start=0&max=20   (제목 검색)
 * GET  /api/import/search?artist=<아티스트 id>&sort=popular|new&…  (P의 곡)
 * GET  /api/import/artists?q=…                (P 검색, 팔로워 순)
 * GET  /api/import/preview?song=<VocaDB 곡 id>
 * POST /api/import/preview  { raw, title?, producer?, rubyOffLines?, noRuby?, tidyBlank?, expandRepeats? }
 * POST /api/import/save     { text, folder?, name?, title?, producer?, singers?, tags?, source }
 * GET  /api/import/meta?id=<글 id>
 * GET  /api/import/fandom/search?q=…          (T20, Vocaloid Lyrics Wiki 제목 검색)
 * GET  /api/import/fandom/preview?title=<제목 또는 주소>
 */
import { createHash } from "node:crypto";
import { mkdir, realpath, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context, Hono } from "hono";
import { type LyricsOptions, normalizeNewlines, prepareLyrics } from "../../core/lyrics.ts";
import { NotFoundError, PathError, checkRelPath, hashTexts, isInside, readText, resolveTextPath } from "../library.ts";
import { MetaError, type SourceKind, type TextMeta, listMeta, readMeta, writeMeta } from "../meta.ts";
import {
  type VocaDbClient,
  type VocaSong,
  VocaDbError,
  createVocaDbClient,
  songPageUrl,
  summarize,
} from "../vocadb.ts";
import { type FandomClient, FandomError, createFandomClient, parseSongPage } from "../fandom.ts";
import type { ExtContext, Register } from "./context.ts";

class BadRequest extends Error {}
class Conflict extends Error {}

/** 본문 상한 (가사 한 곡은 수 KB) */
const MAX_TEXT = 512 * 1024;

const FS_REPLACE: Readonly<Record<string, string>> = {
  "/": "／", "\\": "＼", ":": "：", "*": "＊", "?": "？", '"': "＂", "<": "＜", ">": "＞", "|": "｜",
};

/** 파일·폴더 이름 한 칸. 못 쓰는 글자는 전각으로, 제어 문자는 지우고, 앞 점·끝 점/공백을 뗀다. */
export function safeSegment(s: string, fallback = "무제"): string {
  let t = s
    .normalize("NFC")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: 제어 문자를 지운다
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[/\\:*?"<>|]/g, (c) => FS_REPLACE[c]!)
    .trim()
    .replace(/^\.+/, "")
    .replace(/[.\s　]+$/u, "");
  const chars = [...t];
  if (chars.length > 80) t = chars.slice(0, 80).join("").trim();
  return t === "" ? fallback : t;
}

/** 파일 이름(.txt 붙음). '.reading'으로 끝나면 읽기 파일과 헷갈리므로 '_'를 붙인다. */
export function safeFileName(name: string): string {
  let s = safeSegment(name.replace(/\.txt$/i, ""));
  if (s.endsWith(".reading")) s += "_";
  return `${s}.txt`;
}

/** 폴더 경로(/ 구분). 칸마다 safeSegment. '.'·'..' 칸은 거부한다. ""는 textsDir 자체. */
export function safeFolder(folder: string): string {
  const parts = folder.split("/").filter((p) => p.trim() !== "");
  if (parts.some((p) => p.trim() === "." || p.trim() === "..")) throw new PathError(`잘못된 폴더: ${folder}`);
  const out = parts.map((p) => safeSegment(p, "_")).join("/");
  checkRelPath(out, true);
  return out;
}

/** 기본 저장 위치 (§9 결정 5): vocaloid/<P명>/<곡명>.txt */
export function defaultLocation(title: string, producer?: string): { folder: string; name: string } {
  const p = producer?.trim();
  return { folder: p ? `vocaloid/${safeSegment(p, "_")}` : "vocaloid", name: safeFileName(title) };
}

const joinId = (folder: string, name: string) => (folder === "" ? name : `${folder}/${name}`);

/** textsDir 안에 새 글을 쓴다. 폴더는 한 칸씩 만들며 밖을 가리키는 링크를 막는다. 이미 있으면 Conflict. */
async function writeNewText(textsDir: string, folder: string, name: string, content: string) {
  await mkdir(textsDir, { recursive: true });
  const realRoot = await realpath(textsDir);
  let dir = realRoot;
  for (const seg of folder === "" ? [] : folder.split("/")) {
    const next = join(dir, seg);
    try {
      await mkdir(next);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    const real = await realpath(next);
    if (!isInside(realRoot, real)) throw new PathError(`디렉터리 밖을 가리킴: ${folder}`);
    if (!(await stat(real)).isDirectory()) throw new PathError(`폴더가 아님: ${folder}`);
    dir = real;
  }
  const id = joinId(folder, name);
  const buf = Buffer.from(content, "utf8");
  try {
    // wx: 이미 있으면(링크 포함) 실패 → 덮어쓰지 않는다
    await writeFile(join(dir, name), buf, { flag: "wx" });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") throw new Conflict(`이미 있는 글입니다: ${id}`);
    throw e;
  }
  await resolveTextPath(textsDir, id); // 마지막 경로 확인
  return { id, sha1: createHash("sha1").update(buf).digest("hex") };
}

async function textExists(textsDir: string, id: string): Promise<boolean> {
  try {
    await resolveTextPath(textsDir, id);
    return true;
  } catch (e) {
    if (e instanceof NotFoundError) return false;
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return false; // textsDir 없음
    throw e;
  }
}

/** VocaDB 곡 id → 지금 서재의 글 id. 메타데이터의 sha1로 실제 위치를 찾는다(옮겨도 따라감). */
async function importedSongs(paths: { textsDir: string; dataDir: string }): Promise<Map<number, string>> {
  const metas = (await listMeta(paths.dataDir)).filter((m) => m.vocadbSongId !== undefined || m.vocadbOriginalId !== undefined);
  const out = new Map<number, string>();
  if (metas.length === 0) return out;
  let hashes: { id: string; sha1: string }[] = [];
  try {
    hashes = await hashTexts(paths.textsDir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  const bySha = new Map(hashes.map((h) => [h.sha1, h.id]));
  for (const m of metas) {
    const id = bySha.get(m.sha1);
    if (id === undefined) continue;
    for (const s of [m.vocadbSongId, m.vocadbOriginalId]) if (s !== undefined && !out.has(s)) out.set(s, id);
  }
  return out;
}

/** Fandom 페이지 주소 → 지금 서재의 글 id (출처 fandom 메타데이터의 url로 찾는다). */
async function importedPages(paths: { textsDir: string; dataDir: string }): Promise<Map<string, string>> {
  const metas = (await listMeta(paths.dataDir)).filter((m) => m.source === "fandom" && m.url);
  const out = new Map<string, string>();
  if (metas.length === 0) return out;
  let hashes: { id: string; sha1: string }[] = [];
  try {
    hashes = await hashTexts(paths.textsDir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  const bySha = new Map(hashes.map((h) => [h.sha1, h.id]));
  for (const m of metas) {
    const id = bySha.get(m.sha1);
    if (id !== undefined && !out.has(m.url!)) out.set(m.url!, id);
  }
  return out;
}

const songOut = (s: VocaSong, imported: Map<number, string>) => ({
  ...summarize(s),
  songUrl: songPageUrl(s.id),
  imported: imported.get(s.id) ?? (s.originalVersionId !== undefined ? imported.get(s.originalVersionId) : undefined) ?? null,
});

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const optStr = (v: unknown, k: string): string | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new BadRequest(`${k}가 문자열이 아닙니다`);
  return v;
};
const optPosInt = (v: unknown, k: string): number | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isInteger(v) || v <= 0) throw new BadRequest(`${k}가 양의 정수가 아닙니다`);
  return v;
};
const optStrArr = (v: unknown, k: string): string[] | undefined => {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) || !v.every((s) => typeof s === "string")) throw new BadRequest(`${k}가 문자열 목록이 아닙니다`);
  return v as string[];
};

async function jsonBody(c: Context): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new BadRequest("JSON이 아닙니다");
  }
  if (!isObj(body)) throw new BadRequest("요청이 객체가 아닙니다");
  return body;
}

function lyricsOptions(b: Record<string, unknown>): LyricsOptions {
  const off = b.rubyOffLines;
  if (off !== undefined && (!Array.isArray(off) || !off.every((n) => Number.isInteger(n) && n >= 0))) {
    throw new BadRequest("rubyOffLines가 줄 번호 목록이 아닙니다");
  }
  const bool = (k: string) => {
    const v = b[k];
    if (v !== undefined && typeof v !== "boolean") throw new BadRequest(`${k}가 참/거짓이 아닙니다`);
    return v as boolean | undefined;
  };
  return {
    rubyOffLines: off as number[] | undefined,
    noRuby: bool("noRuby"),
    tidyBlank: bool("tidyBlank"),
    expandRepeats: bool("expandRepeats"),
    title: optStr(b.title, "title"),
    producer: optStr(b.producer, "producer"),
  };
}

/** 오류를 상태 코드로 바꾼다. 서버 전체 onError에 기대지 않는다(테스트에서 이 모듈만 띄울 수 있게). */
function handle(fn: (c: Context) => Promise<Response>) {
  return async (c: Context) => {
    try {
      return await fn(c);
    } catch (e) {
      if (e instanceof BadRequest || e instanceof PathError || e instanceof MetaError) return c.json({ error: e.message }, 400);
      if (e instanceof NotFoundError) return c.json({ error: `없음: ${e.message}` }, 404);
      if (e instanceof Conflict) return c.json({ error: e.message }, 409);
      if (e instanceof FandomError) {
        const status = e.status === 404 ? 404 : e.status === 400 ? 400 : 502;
        return c.json({ error: e.message }, status);
      }
      if (e instanceof VocaDbError) {
        const status = e.status === 404 ? 404 : e.status === 400 ? 400 : 502;
        return c.json({ error: e.message }, status);
      }
      throw e;
    }
  };
}

export type ImporterDeps = {
  /** VocaDB 클라이언트 (테스트는 가짜 fetch로 만든 것을 넣는다) */
  client?: VocaDbClient;
  /** Fandom 위키 클라이언트 (T20) */
  fandom?: FandomClient;
  now?: () => Date;
};

export function createImporter(deps: ImporterDeps = {}): Register {
  return (app: Hono, ctx: ExtContext) => {
    const client = deps.client ?? createVocaDbClient();
    const fandom = deps.fandom ?? createFandomClient();
    const now = deps.now ?? (() => new Date());

    app.get(
      "/api/import/search",
      handle(async (c) => {
        // 제목 검색(q) 또는 P의 곡(artist=<VocaDB 아티스트 id>, sort=popular|new)
        const q = (c.req.query("q") ?? "").trim();
        const artistQ = c.req.query("artist");
        const artistId = artistQ === undefined ? undefined : Number(artistQ);
        if (artistId !== undefined && (!Number.isInteger(artistId) || artistId <= 0)) throw new BadRequest("artist가 아티스트 id가 아닙니다");
        if (q === "" && artistId === undefined) return c.json({ items: [], totalCount: 0 });
        const types = c.req.query("types");
        const start = Number(c.req.query("start") ?? 0);
        const max = Number(c.req.query("max") ?? 20);
        const sortQ = c.req.query("sort");
        const sort = sortQ === "new" ? "PublishDate" : sortQ === "popular" || (artistId !== undefined && !sortQ) ? "RatingScore" : undefined;
        const r = await client.searchSongs(q, {
          // 기본: 원곡 + 리마스터(P 본인이 다시 낸 곡. 예: Orangestar 空奏列車는 VocaDB에서 Remaster다)
          songTypes: types === "all" ? "" : types || "Original,Remaster",
          start: Number.isFinite(start) ? start : 0,
          maxResults: Number.isFinite(max) ? max : 20,
          ...(artistId !== undefined ? { artistId } : {}),
          ...(sort ? { sort } : {}),
        });
        const imported = await importedSongs(ctx.paths());
        return c.json({ items: r.items.map((s) => songOut(s, imported)), totalCount: r.totalCount });
      }),
    );

    // P(아티스트) 검색: GET /api/import/artists?q= → { items: VocaArtist[] } (팔로워 순)
    app.get(
      "/api/import/artists",
      handle(async (c) => {
        const q = (c.req.query("q") ?? "").trim();
        if (q === "") return c.json({ items: [] });
        return c.json({ items: await client.searchArtists(q) });
      }),
    );

    app.get(
      "/api/import/preview",
      handle(async (c) => {
        const songId = Number(c.req.query("song"));
        if (!Number.isInteger(songId) || songId <= 0) throw new BadRequest("song이 곡 id가 아닙니다");
        const { song, lyricsSong, lyrics } = await client.findJapaneseLyrics(songId);
        const paths = ctx.paths();
        const imported = await importedSongs(paths);
        if (!lyricsSong || !lyrics) {
          return c.json({ error: "일본어 원문 가사가 없습니다", song: songOut(song, imported) }, 404);
        }
        const title = lyricsSong.name || song.name;
        const producer = (lyricsSong.producers.length > 0 ? lyricsSong.producers : song.producers).join("・");
        const singers = lyricsSong.singers.length > 0 ? lyricsSong.singers : song.singers;
        const raw = normalizeNewlines(lyrics.value);
        const { text, points } = prepareLyrics(raw, { title, producer });
        const { folder, name } = defaultLocation(title, producer);
        const id = joinId(folder, name);
        return c.json({
          song: songOut(song, imported),
          lyricsSong: songOut(lyricsSong, imported),
          lyrics: { id: lyrics.id, source: lyrics.source, url: lyrics.url },
          raw,
          points,
          text,
          title,
          producer,
          singers,
          folder,
          name,
          id,
          exists: await textExists(paths.textsDir, id),
          source: {
            kind: "vocadb",
            songId: song.id,
            originalSongId: lyricsSong.id !== song.id ? lyricsSong.id : undefined,
            lyricsId: lyrics.id,
            url: songPageUrl(song.id),
            lyricsSource: lyrics.source || undefined,
            lyricsUrl: lyrics.url || undefined,
          },
        });
      }),
    );

    // 붙여넣기·옵션을 바꾼 미리보기. 화면은 core/lyrics.ts를 직접 불러도 된다(같은 결과).
    app.post(
      "/api/import/preview",
      handle(async (c) => {
        const b = await jsonBody(c);
        if (typeof b.raw !== "string") throw new BadRequest("raw가 문자열이 아닙니다");
        if (b.raw.length > MAX_TEXT) throw new BadRequest("가사가 너무 깁니다");
        const opts = lyricsOptions(b);
        const raw = normalizeNewlines(b.raw);
        const { text, points } = prepareLyrics(raw, opts);
        const loc = opts.title?.trim() ? defaultLocation(opts.title, opts.producer) : null;
        return c.json({ raw, points, text, folder: loc?.folder ?? null, name: loc?.name ?? null });
      }),
    );

    app.post(
      "/api/import/save",
      handle(async (c) => {
        const b = await jsonBody(c);
        if (typeof b.text !== "string" || b.text.trim() === "") throw new BadRequest("text가 비었습니다");
        if (b.text.length > MAX_TEXT) throw new BadRequest("글이 너무 깁니다");
        const title = optStr(b.title, "title")?.trim();
        const producer = optStr(b.producer, "producer")?.trim();
        const singers = optStrArr(b.singers, "singers");
        const tags = optStrArr(b.tags, "tags");
        if (!isObj(b.source)) throw new BadRequest("source가 없습니다");
        const s = b.source;
        if (s.kind !== "vocadb" && s.kind !== "fandom" && s.kind !== "paste") throw new BadRequest("source.kind가 잘못되었습니다");

        const nameIn = optStr(b.name, "name");
        const folderIn = optStr(b.folder, "folder");
        if ((nameIn === undefined || nameIn.trim() === "") && !title) throw new BadRequest("name 또는 title이 필요합니다");
        const def = defaultLocation(title ?? nameIn ?? "", producer);
        const folder = folderIn === undefined ? def.folder : safeFolder(folderIn);
        const name = nameIn !== undefined && nameIn.trim() !== "" ? safeFileName(nameIn) : def.name;

        let content = normalizeNewlines(b.text);
        if (!content.endsWith("\n")) content += "\n";
        // 출처 칸은 쓰기 전에 검사한다(잘못된 요청으로 파일만 남지 않게).
        const fields = {
          source: s.kind as SourceKind,
          vocadbSongId: optPosInt(s.songId, "source.songId"),
          vocadbOriginalId: optPosInt(s.originalSongId, "source.originalSongId"),
          vocadbLyricsId: optPosInt(s.lyricsId, "source.lyricsId"),
          url: optStr(s.url, "source.url"),
          lyricsSource: optStr(s.lyricsSource, "source.lyricsSource"),
          lyricsUrl: optStr(s.lyricsUrl, "source.lyricsUrl"),
          license: optStr(s.license, "source.license"),
          title,
          producer,
          singers,
          importedAt: now().toISOString(),
          tags: tags ?? [],
        };
        const paths = ctx.paths();
        const { id, sha1 } = await writeNewText(paths.textsDir, folder, name, content);
        const meta: TextMeta = { version: 1, sha1, textId: id, ...fields };
        const saved = await writeMeta(paths.dataDir, meta);
        return c.json({ id, sha1, meta: saved }, 201);
      }),
    );

    // T20: Vocaloid Lyrics Wiki. 본문 검색은 막혀 있어 제목 앞부분으로 찾는다.
    app.get(
      "/api/import/fandom/search",
      handle(async (c) => {
        const q = (c.req.query("q") ?? "").trim();
        if (q === "") return c.json({ items: [] });
        const max = Number(c.req.query("max") ?? 20);
        const items = await fandom.search(q, Number.isFinite(max) ? max : 20);
        const imported = await importedPages(ctx.paths());
        return c.json({ items: items.map((p) => ({ ...p, imported: imported.get(p.url) ?? null })) });
      }),
    );

    app.get(
      "/api/import/fandom/preview",
      handle(async (c) => {
        const t = (c.req.query("title") ?? "").trim();
        if (t === "") throw new BadRequest("title이 필요합니다");
        const page = await fandom.getPage(t);
        const paths = ctx.paths();
        const imported = (await importedPages(paths)).get(page.url) ?? null;
        const info = parseSongPage(page.source, page.title);
        const pageOut = { key: page.key, title: page.title, url: page.url, imported };
        if (!info.lyrics) return c.json({ error: "일본어 원문 가사가 없습니다", page: pageOut }, 404);
        const raw = normalizeNewlines(info.lyrics);
        const { text, points } = prepareLyrics(raw, { title: info.title, producer: info.producer });
        const { folder, name } = defaultLocation(info.title, info.producer);
        const id = joinId(folder, name);
        return c.json({
          page: pageOut,
          raw,
          points,
          text,
          title: info.title,
          producer: info.producer,
          singers: info.singers,
          folder,
          name,
          id,
          exists: await textExists(paths.textsDir, id),
          imported,
          source: { kind: "fandom", url: page.url, license: page.license, lyricsSource: "Vocaloid Lyrics Wiki" },
        });
      }),
    );

    app.get(
      "/api/import/meta",
      handle(async (c) => {
        const id = c.req.query("id");
        if (!id) throw new BadRequest("id가 필요합니다");
        const paths = ctx.paths();
        const t = await readText(paths.textsDir, id);
        return c.json({ id, sha1: t.sha1, meta: await readMeta(paths.dataDir, t.sha1) });
      }),
    );
  };
}

export const register: Register = createImporter();
