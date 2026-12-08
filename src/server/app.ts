/** HTTP API (docs/03 §6). 개발 시에는 Vite 미들웨어로, 운영 시에는 main.ts가 띄운다. */
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Hono } from "hono";
import type { Line } from "../core/text.ts";
import { type Config, ConfigError, configPath, resolvedPaths, saveConfig, validatePatch } from "./config.ts";
import { type LoadedText, NotFoundError, PathError, readText, scanTexts } from "./library.ts";
import { type ReadingProvider, fillLine, kuromojiProvider } from "./reading.ts";
import { ValidationError, appendResult, readSummaries, validateResult } from "./store.ts";
import { applyEdits, loadEdits, saveEdits, upsertEdit, validateReading } from "./readingEdits.ts";

export class ConflictError extends Error {}

type ReadingCache = { version: number; sha1: string; readingKey: string; provider: string; lines: Line[] };

/** 본문 파싱(text.ts)이나 읽기 채우기 규칙이 바뀌면 올린다. 2: 루비 괄호 ＜＞·<> 추가 */
const CACHE_VERSION = 2;

function readingKey(t: LoadedText, provider: string): string {
  return createHash("sha1")
    .update(`${CACHE_VERSION}\0${provider}\0${(t.readingLines ?? []).join("\n")}`)
    .digest("hex");
}

/** 읽기를 채운 줄. dataDir/readings/<sha1>.json에 캐시한다. */
async function linesWithReading(t: LoadedText, dataDir: string, getProvider: () => Promise<ReadingProvider>) {
  const dir = join(dataDir, "readings");
  const path = join(dir, `${t.sha1}.json`);
  const provider = await getProvider();
  const key = readingKey(t, provider.name);
  try {
    const cached = JSON.parse(await readFile(path, "utf8")) as ReadingCache;
    if (cached.version === CACHE_VERSION && cached.readingKey === key) return { lines: cached.lines, key };
  } catch {
    // 캐시 없음 또는 손상 → 새로 만든다
  }
  const lines: Line[] = t.doc.lines.map((l, i) => ({
    segments: fillLine(l.segments, { lineReading: t.readingLines?.[i], provider }),
  }));
  const body: ReadingCache = { version: CACHE_VERSION, sha1: t.sha1, readingKey: key, provider: provider.name, lines };
  await mkdir(dir, { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(body));
  await rename(tmp, path);
  return { lines, key };
}

/** 자동으로 채운 기본 줄에 사용자 편집을 적용한 줄. */
async function linesForClient(t: LoadedText, dataDir: string, getProvider: () => Promise<ReadingProvider>) {
  const { lines, key } = await linesWithReading(t, dataDir, getProvider);
  const edits = await loadEdits(dataDir, t.sha1, key);
  return { lines: applyEdits(lines, edits), base: lines, key, edits };
}

export function createApp(
  initial: Config,
  getProvider: () => Promise<ReadingProvider> = kuromojiProvider,
  opts: { configPath?: string } = {},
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
    if (err instanceof ConflictError) return c.json({ error: err.message }, 409);
    console.error(err);
    return c.json({ error: "서버 오류" }, 500);
  });

  app.get("/api/config", (c) =>
    c.json({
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

  return app;
}
