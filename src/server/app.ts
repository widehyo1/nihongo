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

type ReadingCache = { version: 1; sha1: string; readingKey: string; provider: string; lines: Line[] };

const CACHE_VERSION = 1;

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
    if (cached.version === CACHE_VERSION && cached.readingKey === key) return cached.lines;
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
  return lines;
}

export function createApp(
  initial: Config,
  getProvider: () => Promise<ReadingProvider> = kuromojiProvider,
  opts: { configPath?: string } = {},
): Hono {
  const app = new Hono();
  let config = initial;
  let paths = resolvedPaths(config);

  app.onError((err, c) => {
    if (err instanceof PathError || err instanceof ValidationError || err instanceof ConfigError) {
      return c.json({ error: err.message }, 400);
    }
    if (err instanceof NotFoundError) return c.json({ error: `없음: ${err.message}` }, 404);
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

  app.get("/api/texts/:id{.+}", async (c) => {
    const id = c.req.param("id");
    const t = await readText(paths.textsDir, id);
    const lines = await linesWithReading(t, paths.dataDir, getProvider);
    return c.json({ id, title: t.doc.title, sha1: t.sha1, lines });
  });

  return app;
}
