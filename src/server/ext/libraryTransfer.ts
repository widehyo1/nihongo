/**
 * 서재 내보내기 / 가져오기 API (Windows ↔ macOS 양방향, 기록 제외).
 * - GET  /api/library/export?folder=<경로>
 *   포함: texts/<경로>.txt(+ .reading.txt), edits/<sha1>.edits.json, meta/<sha1>.json, user-readings.json, manifest.json
 *   제외: results.jsonl(타자 기록), vocab/, study/, readings/<sha1>.json(자동 캐시), dict/, trash/, OS 잡파일(.DS_Store 등)
 * - POST /api/library/import?mode=skip|overwrite  (raw application/zip body)
 *   모든 경로는 NFC 정규화 + OS 잡파일 무시 + 경로 탈출 차단.
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, realpath, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Hono } from "hono";
import { PathError, checkRelPath, isInside, resolveFolderPath } from "../library.ts";
import { ValidationError } from "../store.ts";
import { type UserReadings, mergeUserReadings } from "../userReadings.ts";
import { type ZipEntry, ZipError, createZip, isOsJunkPath, normalizeZipPath, readZip } from "../zip.ts";
import type { ExtContext, Register } from "./context.ts";

const MAX_IMPORT_ZIP = 64 * 1024 * 1024;
const SHA1_RE = /^[0-9a-f]{40}$/;

async function collectTextFiles(
  realRoot: string,
  dir: string,
  relPrefix: string,
  out: { rel: string; abs: string }[],
): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const nameNfc = e.name.normalize("NFC");
    if (isOsJunkPath(nameNfc)) continue;
    const full = join(dir, e.name);
    let real: string;
    try {
      real = await realpath(full);
    } catch {
      continue;
    }
    if (!isInside(realRoot, real)) continue;
    const st = await stat(real);
    const rel = relPrefix ? `${relPrefix}/${nameNfc}` : nameNfc;
    if (st.isDirectory()) {
      await collectTextFiles(realRoot, real, rel, out);
    } else if (st.isFile() && nameNfc.endsWith(".txt")) {
      out.push({ rel, abs: real });
    }
  }
}

async function readIfExists(path: string): Promise<Buffer | null> {
  try {
    return await readFile(path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

/** 디렉터리 안에 NFC 기준 같은 이름의 파일이 있으면 실제 디스크 파일명을 돌려준다(macOS NFD 파일 충돌 감지) */
async function findMatchingDiskFile(dir: string, targetNameNfc: string): Promise<string | null> {
  try {
    const names = await readdir(dir);
    for (const n of names) {
      if (n.normalize("NFC") === targetNameNfc) return n;
    }
  } catch {
    // 디렉터리 없음
  }
  return null;
}

/** textsDir 내부에 안전하게 폴더를 만들고 NFC 파일명으로 기록한다 */
async function writeImportedText(
  textsDir: string,
  relNfc: string,
  data: Buffer,
  mode: "skip" | "overwrite",
): Promise<"added" | "updated" | "skipped"> {
  if (!relNfc.endsWith(".txt") || relNfc.startsWith("/") || /^[A-Za-z]:/.test(relNfc)) {
    throw new PathError(`허용되지 않는 글 경로: ${relNfc}`);
  }
  checkRelPath(relNfc, false);
  const parts = relNfc.split("/");
  if (parts.some((p) => p === "" || p === "." || p === ".." || isOsJunkPath(p))) {
    throw new PathError(`잘못된 글 경로: ${relNfc}`);
  }

  await mkdir(textsDir, { recursive: true });
  const realRoot = await realpath(textsDir);
  let dir = realRoot;
  for (const seg of parts.slice(0, -1)) {
    const existing = await findMatchingDiskFile(dir, seg);
    const nextDir = join(dir, existing ?? seg);
    try {
      await mkdir(nextDir);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    const real = await realpath(nextDir);
    if (!isInside(realRoot, real)) throw new PathError(`디렉터리 밖을 가리킴: ${relNfc}`);
    if (!(await stat(real)).isDirectory()) throw new PathError(`폴더가 아님: ${relNfc}`);
    dir = real;
  }

  const fileName = parts.at(-1)!;
  const existingDiskName = await findMatchingDiskFile(dir, fileName);
  if (existingDiskName !== null) {
    if (mode === "skip") return "skipped";
    // 기존 NFD 파일명이 다르면 제거하고 NFC로 저장
    if (existingDiskName !== fileName) {
      await unlink(join(dir, existingDiskName)).catch(() => {});
    }
    await writeFile(join(dir, fileName), data);
    return "updated";
  }

  await writeFile(join(dir, fileName), data, { flag: "wx" });
  return "added";
}

export const register: Register = (app: Hono, ctx: ExtContext) => {
  app.get("/api/library/export", async (c) => {
    const folderIn = (c.req.query("folder") ?? "").trim();
    const { textsDir, dataDir } = ctx.paths();

    const files: { rel: string; abs: string }[] = [];
    try {
      const realRoot = await realpath(textsDir);
      const startDir = folderIn === "" ? realRoot : await resolveFolderPath(textsDir, folderIn);
      const prefix = folderIn === "" ? "" : normalizeZipPath(folderIn).replace(/\/+$/, "");
      await collectTextFiles(realRoot, startDir, prefix, files);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }

    const entries: ZipEntry[] = [];
    const shas = new Set<string>();
    let textCount = 0;
    let readingFileCount = 0;

    for (const f of files.sort((a, b) => a.rel.localeCompare(b.rel))) {
      const data = await readFile(f.abs);
      entries.push({ name: `texts/${f.rel}`, data });
      if (f.rel.endsWith(".reading.txt")) {
        readingFileCount++;
      } else {
        textCount++;
        shas.add(createHash("sha1").update(data).digest("hex"));
      }
    }

    let editsCount = 0;
    let metaCount = 0;
    for (const sha of [...shas].sort()) {
      const editBuf = await readIfExists(join(dataDir, "readings", `${sha}.edits.json`));
      if (editBuf) {
        entries.push({ name: `edits/${sha}.edits.json`, data: editBuf });
        editsCount++;
      }
      const metaBuf = await readIfExists(join(dataDir, "meta", `${sha}.json`));
      if (metaBuf) {
        entries.push({ name: `meta/${sha}.json`, data: metaBuf });
        metaCount++;
      }
    }

    const userDictBuf = await readIfExists(join(dataDir, "user-readings.json"));
    if (userDictBuf) {
      entries.push({ name: "user-readings.json", data: userDictBuf });
    }

    const now = new Date();
    const manifest = {
      version: 1,
      exportedAt: now.toISOString(),
      folder: folderIn || null,
      textCount,
      readingFileCount,
      editsCount,
      metaCount,
      hasUserReadings: userDictBuf !== null,
    };
    entries.unshift({ name: "manifest.json", data: Buffer.from(JSON.stringify(manifest, null, 2) + "\n", "utf8") });

    const zip = createZip(entries, now);
    const stamp = now.toISOString().slice(0, 10);
    return new Response(new Uint8Array(zip), {
      status: 200,
      headers: {
        "content-type": "application/zip",
        "content-disposition": `attachment; filename="nihongo-library-${stamp}.zip"`,
        "cache-control": "no-store",
      },
    });
  });

  app.post("/api/library/import", async (c) => {
    const modeQ = c.req.query("mode") ?? "skip";
    if (modeQ !== "skip" && modeQ !== "overwrite") {
      throw new ValidationError("mode는 skip 또는 overwrite여야 합니다");
    }
    const mode: "skip" | "overwrite" = modeQ;

    const ab = await c.req.arrayBuffer();
    if (ab.byteLength === 0) throw new ValidationError("ZIP 파일이 비었습니다");
    if (ab.byteLength > MAX_IMPORT_ZIP) throw new ValidationError("ZIP 파일이 너무 큽니다(상한 64MB)");

    let entries: ZipEntry[];
    try {
      entries = readZip(Buffer.from(ab));
    } catch (e) {
      if (e instanceof ZipError) throw new ValidationError(e.message);
      throw e;
    }

    const { textsDir, dataDir } = ctx.paths();
    let added = 0;
    let updated = 0;
    let skipped = 0;
    let editsImported = 0;
    let metaImported = 0;
    let userReadingsAdded = 0;
    let userReadingsUpdated = 0;

    for (const e of entries) {
      if (e.name === "manifest.json") continue;

      if (e.name.startsWith("texts/")) {
        const rel = e.name.slice("texts/".length);
        if (!rel.endsWith(".txt")) continue;
        const r = await writeImportedText(textsDir, rel, e.data, mode);
        if (r === "added") added++;
        else if (r === "updated") updated++;
        else skipped++;
        continue;
      }

      const editMatch = /^edits\/([0-9a-f]{40})\.edits\.json$/.exec(e.name);
      if (editMatch && SHA1_RE.test(editMatch[1]!)) {
        try {
          const parsed = JSON.parse(e.data.toString("utf8")) as { version?: unknown; edits?: unknown };
          if (parsed.version !== 1 || !Array.isArray(parsed.edits)) continue;
        } catch {
          continue;
        }
        const dir = join(dataDir, "readings");
        const dst = join(dir, `${editMatch[1]!}.edits.json`);
        const exists = (await readIfExists(dst)) !== null;
        if (!exists || mode === "overwrite") {
          await mkdir(dir, { recursive: true });
          await writeFile(dst, e.data);
          editsImported++;
        }
        continue;
      }

      const metaMatch = /^meta\/([0-9a-f]{40})\.json$/.exec(e.name);
      if (metaMatch && SHA1_RE.test(metaMatch[1]!)) {
        try {
          const parsed = JSON.parse(e.data.toString("utf8")) as { version?: unknown; sha1?: unknown };
          if (parsed.version !== 1 || parsed.sha1 !== metaMatch[1]!) continue;
        } catch {
          continue;
        }
        const dir = join(dataDir, "meta");
        const dst = join(dir, `${metaMatch[1]!}.json`);
        const exists = (await readIfExists(dst)) !== null;
        if (!exists || mode === "overwrite") {
          await mkdir(dir, { recursive: true });
          await writeFile(dst, e.data);
          metaImported++;
        }
        continue;
      }

      if (e.name === "user-readings.json") {
        let incoming: UserReadings;
        try {
          const parsed = JSON.parse(e.data.toString("utf8")) as unknown;
          if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) continue;
          incoming = {};
          for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
            if (typeof v === "string") incoming[k.normalize("NFC")] = v.normalize("NFC");
          }
        } catch {
          continue;
        }
        const m = await mergeUserReadings(dataDir, incoming, mode === "overwrite");
        userReadingsAdded += m.added;
        userReadingsUpdated += m.updated;
      }
    }

    return c.json({
      mode,
      added,
      updated,
      skipped,
      editsImported,
      metaImported,
      userReadingsAdded,
      userReadingsUpdated,
    });
  });
};
