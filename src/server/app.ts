/** HTTP API (docs/03 §6). 개발 시에는 Vite 미들웨어로, 운영 시에는 main.ts가 띄운다. */
import { readFileSync } from "node:fs";
import { mkdir, realpath, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Hono } from "hono";
import { normalizeNewlines } from "../core/lyrics.ts";
import { parseDocument, parseLine } from "../core/text.ts";
import { type Config, ConfigError, configPath, resolvedPaths, saveConfig, validatePatch } from "./config.ts";
import { FolderConflictError, relinkTexts } from "./folders.ts";
import { NotFoundError, PathError, isInside, readText, readTextRaw, resolveTextPath, scanTexts, writeTextRaw } from "./library.ts";
import { readMeta, writeMeta } from "./meta.ts";
import { type ReadingProvider, fillLine, kuromojiProvider } from "./reading.ts";
import { ValidationError, appendResult, readSummaries, validateResult } from "./store.ts";
import { loadUserDict } from "./userReadings.ts";
// 읽기 캐시 열쇠(readingKey, 사용자 읽기 사전 해시 포함)와 읽기 채운 줄(linesWithReading)은 readingEdits.ts에 있다.
import { linesForClient, saveEdits, upsertEdit, validateReading } from "./readingEdits.ts";
import type { FetchLike } from "./dict/index.ts";
import type { ExtContext } from "./ext/context.ts";
import { register as registerDict } from "./ext/dict.ts";
import { register as registerFolders } from "./ext/folders.ts";
import {
  type ImporterDeps,
  createImporter,
  register as registerImporter,
  safeFileName,
  safeFolder,
} from "./ext/importer.ts";
import { register as registerLibraryTransfer } from "./ext/libraryTransfer.ts";
import { register as registerReadPractice } from "./ext/readPractice.ts";
import { register as registerStudy } from "./ext/study.ts";
import { register as registerVocab } from "./ext/vocab.ts";
import { register as registerWords } from "./ext/words.ts";

export class ConflictError extends Error {}

const APP_VERSION: string = (() => {
  try {
    const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version?: unknown };
    return typeof pkg.version === "string" ? pkg.version : "0.0.0";
  } catch {
    return "0.0.0";
  }
})();

export function createApp(
  initial: Config,
  getProvider: () => Promise<ReadingProvider> = kuromojiProvider,
  /** importer: 가져오기 API의 VocaDB·Fandom 클라이언트 주입(e2e는 가짜 fetch, tests/e2e/fake-net.ts) */
  opts: { configPath?: string; importer?: ImporterDeps; dictFetch?: FetchLike } = {},
): Hono {
  const app = new Hono();
  // API 응답은 브라우저가 저장하지 않게 한다(목록·기록이 늘 최신이어야 한다).
  app.use("/api/*", async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
  });
  let config = initial;
  let paths = resolvedPaths(config);

  app.onError((err, c) => {
    if (err instanceof PathError || err instanceof ValidationError || err instanceof ConfigError) {
      return c.json({ error: err.message }, 400);
    }
    if (err instanceof NotFoundError) return c.json({ error: `없음: ${err.message}` }, 404);
    if (err instanceof ConflictError || err instanceof FolderConflictError) return c.json({ error: err.message }, 409);
    console.error(err);
    return c.json({ error: "서버 오류" }, 500);
  });

  app.get("/api/config", (c) =>
    c.json({
      version: APP_VERSION,
      inputMode: config.inputMode,
      linesPerPage: config.linesPerPage,
      gaugeMaxKpm: config.gaugeMaxKpm,
      testSeconds: config.testSeconds,
      enterOnly: config.enterOnly,
      autoAdvance: config.autoAdvance,
      resultPerPage: config.resultPerPage,
      punctMap: config.punctMap,
      textsDir: paths.textsDir,
      textsDirRaw: config.textsDir,
      dataDir: paths.dataDir,
    }),
  );

  app.put("/api/config", async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      throw new ConfigError("JSON이 아닙니다");
    }
    const patch = validatePatch(body);
    const next: Config = { ...config, ...patch };
    await saveConfig(opts.configPath ?? configPath(), next);
    config = next;
    paths = resolvedPaths(config);
    return c.json({ ok: true });
  });

  app.get("/api/texts", async (c) => {
    let texts;
    try {
      texts = await scanTexts(paths.textsDir);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return c.json([]);
      throw e;
    }
    // Finder로 옮긴 글의 기록을 sha1로 잇는다(T2). scanTexts가 이미 sha1을 구했으므로 다시 읽지 않는다.
    await relinkTexts(paths.dataDir, texts);
    const sums = await readSummaries(paths.dataDir);
    return c.json(
      texts.map((t) => {
        const s = sums.get(t.id);
        if (!s) return t;
        const p = s.progress;
        // 글이 바뀌지 않았고(sha1 같음) 끝까지 치지 않았을 때만 이어 치기를 제안한다.
        const resumable = p && p.sha1 === t.sha1 && !p.completed && (p.nextLine > 0 || p.nextSeg > 0);
        return {
          ...t,
          plays: s.plays,
          best: s.best,
          lastPlayed: p?.ts,
          resumeLine: resumable ? p.nextLine : undefined,
          resumeSeg: resumable ? p.nextSeg : undefined,
        };
      }),
    );
  });

  app.post("/api/results", async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      throw new ValidationError("JSON이 아닙니다");
    }
    const r = validateResult(body);
    await readText(paths.textsDir, r.text); // 존재하는 글인지 확인(경로 검사 포함)
    await appendResult(paths.dataDir, r);
    return c.json({ ok: true }, 201);
  });

  // 원문 읽기·저장(앱 내 본문·후리가나 수정). 글 id는 하위 폴더를 포함할 수 있어 ?id= 로 받는다.
  const MAX_RAW_TEXT = 512 * 1024;
  app.post("/api/preview-readings", async (c) => {
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      throw new ValidationError("JSON이 아닙니다");
    }
    if (typeof body.text !== "string") throw new ValidationError("본문이 문자열이 아닙니다");
    if (body.text.length > MAX_RAW_TEXT) throw new ValidationError("글이 너무 깁니다");
    const provider = await getProvider();
    const userDict = await loadUserDict(paths.dataDir);
    const rawLines = normalizeNewlines(body.text).replace(/\n$/, "").split("\n");
    const lines = rawLines.map((l) => {
      const t = l.trim();
      if (t === "") return { kind: "blank" as const };
      const m = /^#\s+(.+)$/.exec(t);
      if (m) return { kind: "title" as const, title: m[1]! };
      return { kind: "line" as const, segments: fillLine(parseLine(l), { provider, userDict }) };
    });
    return c.json({ lines });
  });

  app.get("/api/text-raw", async (c) => {
    const id = c.req.query("id");
    if (!id) throw new ValidationError("id가 없습니다");
    return c.json(await readTextRaw(paths.textsDir, id));
  });

  app.post("/api/text-raw", async (c) => {
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      throw new ValidationError("JSON이 아닙니다");
    }
    if (typeof body.raw !== "string") throw new ValidationError("본문이 문자열이 아닙니다");
    if (body.raw.length > MAX_RAW_TEXT) throw new ValidationError("글이 너무 깁니다");
    if (body.folder !== undefined && typeof body.folder !== "string") throw new ValidationError("folder가 문자열이 아닙니다");
    if (body.name !== undefined && typeof body.name !== "string") throw new ValidationError("name이 문자열이 아닙니다");
    if (body.title !== undefined && typeof body.title !== "string") throw new ValidationError("title이 문자열이 아닙니다");

    const titleIn = (body.title ?? "").trim();
    const nameIn = (body.name ?? "").trim();
    const folderIn = (body.folder ?? "").trim();

    let content = normalizeNewlines(body.raw);
    if (titleIn !== "" && !/^#\s+/.test(content.trimStart())) {
      content = `# ${titleIn}\n${content}`;
    }
    if (!content.endsWith("\n")) content += "\n";

    const parsed = parseDocument(content, "");
    if (parsed.lines.length === 0) throw new ValidationError("본문에 내용이 없습니다");

    const baseName = nameIn || titleIn || parsed.title;
    if (baseName === "") throw new ValidationError("제목 또는 파일 이름을 입력하세요");

    const folder = folderIn === "" ? "" : safeFolder(folderIn);
    const name = safeFileName(baseName);
    const id = folder === "" ? name : `${folder}/${name}`;

    await mkdir(paths.textsDir, { recursive: true });
    const realRoot = await realpath(paths.textsDir);
    let dir = realRoot;
    for (const seg of folder === "" ? [] : folder.split("/")) {
      const nextDir = join(dir, seg);
      try {
        await mkdir(nextDir);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      }
      const real = await realpath(nextDir);
      if (!isInside(realRoot, real)) throw new PathError(`디렉터리 밖을 가리킴: ${folder}`);
      if (!(await stat(real)).isDirectory()) throw new PathError(`폴더가 아님: ${folder}`);
      dir = real;
    }

    try {
      await writeFile(join(dir, name), Buffer.from(content, "utf8"), { flag: "wx" });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") throw new ConflictError(`이미 있는 글입니다: ${id}`);
      throw e;
    }
    await resolveTextPath(paths.textsDir, id);
    const next = await readText(paths.textsDir, id);
    const { lines } = await linesForClient(next, paths.dataDir, getProvider);
    return c.json({ id, title: next.doc.title, sha1: next.sha1, lines, raw: content }, 201);
  });

  app.put("/api/text-raw", async (c) => {
    const id = c.req.query("id");
    if (!id) throw new ValidationError("id가 없습니다");
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      throw new ValidationError("JSON이 아닙니다");
    }
    if (typeof body.raw !== "string") throw new ValidationError("본문이 문자열이 아닙니다");
    if (body.raw.length > MAX_RAW_TEXT) throw new ValidationError("글이 너무 깁니다");
    const norm = normalizeNewlines(body.raw);
    if (norm.trim() === "" || parseDocument(norm, "").lines.length === 0) {
      throw new ValidationError("본문에 내용이 없습니다");
    }
    const prev = await readText(paths.textsDir, id);
    if (body.sha1 !== prev.sha1) throw new ConflictError("글이 바뀌었습니다. 다시 열어 주세요");
    const { raw } = await writeTextRaw(paths.textsDir, id, norm);
    const next = await readText(paths.textsDir, id);
    if (next.sha1 !== prev.sha1) {
      const oldMeta = await readMeta(paths.dataDir, prev.sha1);
      if (oldMeta) await writeMeta(paths.dataDir, { ...oldMeta, sha1: next.sha1, textId: id, title: next.doc.title });
    }
    const { lines } = await linesForClient(next, paths.dataDir, getProvider);
    return c.json({ id, title: next.doc.title, sha1: next.sha1, lines, raw });
  });

  // 읽기 편집: { sha1, line, start, end, reading } — reading이 null이면 원래대로.
  // 경로가 /reading으로 끝나므로 아래 GET /api/texts/:id보다 먼저 등록한다.
  app.put("/api/texts/:id{.+}/reading", async (c) => {
    const id = c.req.param("id");
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      throw new ValidationError("JSON이 아닙니다");
    }
    const t = await readText(paths.textsDir, id);
    if (body.sha1 !== t.sha1) throw new ConflictError("글이 바뀌었습니다. 다시 열어 주세요");
    const { base, key, edits } = await linesForClient(t, paths.dataDir, getProvider);
    const { line, start, end } = body;
    const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
    if (!isInt(line) || !isInt(start) || !isInt(end) || line < 0 || line >= base.length) {
      throw new ValidationError("줄·범위가 잘못되었습니다");
    }
    if (start < 0 || end > base[line]!.segments.length || start >= end) throw new ValidationError("범위가 잘못되었습니다");
    const reading = body.reading === null ? null : validateReading(body.reading);
    await saveEdits(paths.dataDir, t.sha1, key, upsertEdit(edits, { line, start, end, reading }));
    const after = await linesForClient(t, paths.dataDir, getProvider);
    return c.json({ id, title: t.doc.title, sha1: t.sha1, lines: after.lines });
  });

  app.get("/api/texts/:id{.+}", async (c) => {
    const id = c.req.param("id");
    const t = await readText(paths.textsDir, id);
    const { lines } = await linesForClient(t, paths.dataDir, getProvider);
    return c.json({ id, title: t.doc.title, sha1: t.sha1, lines });
  });

  // 확장 모듈 (docs/06 §10). 접두어가 서로 달라 순서는 상관없다.
  const ext: ExtContext = { paths: () => paths, getProvider, dictFetch: opts.dictFetch };
  const importer = opts.importer ? createImporter(opts.importer) : registerImporter;
  for (const reg of [registerFolders, registerLibraryTransfer, importer, registerWords, registerDict, registerVocab, registerStudy, registerReadPractice]) reg(app, ext);

  return app;
}
