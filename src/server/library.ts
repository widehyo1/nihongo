/**
 * 글 디렉터리 (docs/02 §2.1, docs/03 §7 M2).
 * - .txt만 읽는다. <이름>.reading.txt는 같은 글의 읽기 파일이라 목록에서 뺀다.
 * - 인코딩: BOM(UTF-8/UTF-16LE/BE) → UTF-8 → Shift_JIS 순서로 판별한다.
 * - 경로는 textsDir 안에 있어야 한다. .., 절대 경로, 밖을 가리키는 심볼릭 링크는 거부한다.
 * - 폴더 = textsDir의 하위 디렉터리 (docs/06 §4.1). 트리는 listFolders, 조작은 folders.ts.
 */
import { createHash } from "node:crypto";
import { readFile, readdir, realpath, rename, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { normalizeNewlines } from "../core/lyrics.ts";
import { type Document, parseDocument } from "../core/text.ts";

export class PathError extends Error {}
export class NotFoundError extends Error {}

export type Encoding = "utf-8" | "utf-16le" | "utf-16be" | "shift_jis";

export function decodeText(buf: Uint8Array): { text: string; encoding: Encoding } {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(buf.subarray(3)), encoding: "utf-8" };
  }
  if (buf[0] === 0xff && buf[1] === 0xfe) {
    return { text: new TextDecoder("utf-16le").decode(buf.subarray(2)), encoding: "utf-16le" };
  }
  if (buf[0] === 0xfe && buf[1] === 0xff) {
    return { text: new TextDecoder("utf-16be").decode(buf.subarray(2)), encoding: "utf-16be" };
  }
  for (const enc of ["utf-8", "shift_jis"] as const) {
    try {
      return { text: new TextDecoder(enc, { fatal: true }).decode(buf), encoding: enc };
    } catch {
      // 다음 인코딩
    }
  }
  throw new Error("인코딩을 판별할 수 없습니다 (UTF-8, UTF-16, Shift_JIS가 아님)");
}

export const READING_SUFFIX = ".reading.txt";
export const isTextFile = (name: string) => name.endsWith(".txt") && !name.endsWith(READING_SUFFIX);
/** 글 id에 딸린 읽기 파일 id (<이름>.reading.txt). */
export const readingIdOf = (id: string) => id.replace(/\.txt$/, READING_SUFFIX);
const stem = (name: string) => name.replace(/\.txt$/, "");
const toId = (rel: string) => rel.split(sep).join("/");

/** p가 root 아래에 있는가(root 자체는 아님). */
export function isInside(root: string, p: string): boolean {
  const r = relative(root, p);
  return r !== "" && !r.startsWith("..") && !isAbsolute(r);
}

/**
 * 상대 경로(/ 구분)의 모양만 검사한다. 빈 칸·.·..·\·절대 경로·제어 문자는 거부한다.
 * allowEmpty면 ""(textsDir 자체)를 받는다.
 */
export function checkRelPath(p: string, allowEmpty = false): void {
  if (p === "") {
    if (allowEmpty) return;
    throw new PathError("경로가 비었습니다");
  }
  if (isAbsolute(p) || p.includes("\\") || /[\u0000-\u001f]/.test(p)) throw new PathError(`잘못된 경로: ${p}`);
  if (p.split("/").some((s) => s === "" || s === "." || s === "..")) throw new PathError(`잘못된 경로: ${p}`);
}

/** id(textsDir 기준 상대 경로, / 구분)를 실제 경로로 바꾼다. */
export async function resolveTextPath(root: string, id: string): Promise<string> {
  checkRelPath(id);
  if (!isTextFile(id)) throw new PathError(`txt 파일이 아님: ${id}`);
  const realRoot = await realpath(root);
  let real: string;
  try {
    real = await realpath(join(realRoot, ...id.split("/")));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") throw new NotFoundError(id);
    throw e;
  }
  if (!isInside(realRoot, real)) throw new PathError(`디렉터리 밖을 가리킴: ${id}`);
  return real;
}

export type TextEntry = {
  id: string;
  title: string;
  group: string;
  chars: number;
  lines: number;
  sha1?: string;
  encoding?: Encoding;
  error?: string;
};

function countChars(doc: Document): number {
  let n = 0;
  for (const l of doc.lines) for (const s of l.segments) n += [...s.surface].length;
  return n;
}

async function walk(realRoot: string, dir: string, out: string[]): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      await walk(realRoot, p, out);
    } else if ((e.isFile() || e.isSymbolicLink()) && isTextFile(e.name)) {
      let real: string;
      try {
        real = await realpath(p);
      } catch {
        continue;
      }
      if (isInside(realRoot, real)) out.push(relative(realRoot, p));
    }
  }
}

export async function scanTexts(root: string): Promise<TextEntry[]> {
  const realRoot = await realpath(root);
  const rels: string[] = [];
  await walk(realRoot, realRoot, rels);
  rels.sort();
  const out: TextEntry[] = [];
  for (const rel of rels) {
    const id = toId(rel);
    const parts = id.split("/");
    const name = parts.pop()!;
    const base: TextEntry = { id, title: stem(name), group: parts.join("/"), chars: 0, lines: 0 };
    try {
      const buf = await readFile(join(realRoot, rel));
      const sha1 = createHash("sha1").update(buf).digest("hex");
      const { text, encoding } = decodeText(buf);
      const doc = parseDocument(text, base.title);
      out.push({ ...base, title: doc.title, chars: countChars(doc), lines: doc.lines.length, sha1, encoding });
    } catch (e) {
      out.push({ ...base, error: (e as Error).message });
    }
  }
  return out;
}

export type LoadedText = { id: string; doc: Document; sha1: string; readingLines: string[] | null };

/** 글 하나와, 있으면 같은 이름의 .reading.txt를 읽는다. */
export async function readText(root: string, id: string): Promise<LoadedText> {
  const path = await resolveTextPath(root, id);
  const buf = await readFile(path);
  const sha1 = createHash("sha1").update(buf).digest("hex");
  const { text } = decodeText(buf);
  const doc = parseDocument(text, stem(id.split("/").pop()!));
  let readingLines: string[] | null = null;
  try {
    const rpath = await resolveReadingPath(root, id);
    const rtext = decodeText(await readFile(rpath)).text;
    readingLines = parseDocument(rtext, "").lines.map((l) => l.segments.map((s) => s.surface).join(""));
  } catch (e) {
    if (!(e instanceof NotFoundError)) throw e;
  }
  return { id, doc, sha1, readingLines };
}

/** 글 원본 텍스트를 읽는다(앱 내 원문 수정용). 줄바꿈은 \n으로 맞추고 BOM은 뗀다. */
export async function readTextRaw(root: string, id: string): Promise<{ id: string; title: string; sha1: string; raw: string }> {
  const path = await resolveTextPath(root, id);
  const buf = await readFile(path);
  const sha1 = createHash("sha1").update(buf).digest("hex");
  const raw = normalizeNewlines(decodeText(buf).text);
  const doc = parseDocument(raw, stem(id.split("/").pop()!));
  return { id, title: doc.title, sha1, raw };
}

/** 글 원본 텍스트를 UTF-8로 원자적으로 덮어쓴다(임시 파일 → rename). */
export async function writeTextRaw(root: string, id: string, raw: string): Promise<{ sha1: string; raw: string }> {
  const path = await resolveTextPath(root, id);
  let content = normalizeNewlines(raw);
  if (!content.endsWith("\n")) content += "\n";
  const buf = Buffer.from(content, "utf8");
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, buf);
  await rename(tmp, path);
  return { sha1: createHash("sha1").update(buf).digest("hex"), raw: content };
}

async function resolveReadingPath(root: string, id: string): Promise<string> {
  const rid = id.replace(/\.txt$/, READING_SUFFIX);
  const realRoot = await realpath(root);
  let real: string;
  try {
    real = await realpath(join(realRoot, ...rid.split("/")));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") throw new NotFoundError(rid);
    throw e;
  }
  if (!isInside(realRoot, real)) throw new PathError(`디렉터리 밖을 가리킴: ${rid}`);
  return real;
}

/**
 * 폴더 경로(textsDir 기준, ""는 textsDir 자체)를 실제 경로로 바꾼다 (docs/06 §4.1).
 * 디렉터리여야 하고, 심볼릭 링크로 밖을 가리키면 거부한다.
 */
export async function resolveFolderPath(root: string, path: string): Promise<string> {
  checkRelPath(path, true);
  const realRoot = await realpath(root);
  if (path === "") return realRoot;
  let real: string;
  try {
    real = await realpath(join(realRoot, ...path.split("/")));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") throw new NotFoundError(path);
    throw e;
  }
  if (!isInside(realRoot, real)) throw new PathError(`디렉터리 밖을 가리킴: ${path}`);
  if (!(await stat(real)).isDirectory()) throw new PathError(`폴더가 아님: ${path}`);
  return real;
}

export type FolderNode = {
  /** textsDir 기준 경로(/ 구분). 맨 위는 "" */
  path: string;
  name: string;
  /** 이 폴더에 바로 든 글 수 */
  count: number;
  /** 하위 폴더까지 합친 글 수 */
  total: number;
  children: FolderNode[];
};

async function walkFolders(realRoot: string, dir: string, path: string, name: string): Promise<FolderNode> {
  const node: FolderNode = { path, name, count: 0, total: 0, children: [] };
  const entries = await readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      const child = await walkFolders(realRoot, p, path === "" ? e.name : `${path}/${e.name}`, e.name);
      node.children.push(child);
      node.total += child.total;
    } else if ((e.isFile() || e.isSymbolicLink()) && isTextFile(e.name)) {
      // scanTexts와 같은 규칙: 밖을 가리키는 링크는 세지 않는다.
      try {
        if (!isInside(realRoot, await realpath(p))) continue;
      } catch {
        continue;
      }
      node.count++;
    }
  }
  node.total += node.count;
  node.children.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return node;
}

/** 폴더 트리 (docs/06 §4.1). 빈 폴더도 넣는다. 디렉터리를 가리키는 심볼릭 링크는 따라가지 않는다. */
export async function listFolders(root: string): Promise<FolderNode> {
  const realRoot = await realpath(root);
  return walkFolders(realRoot, realRoot, "", "");
}

/** 글 id와 sha1만 (본문 파싱 없이). 기록 잇기(docs/06 §4.1)에 쓴다. */
export async function hashTexts(root: string): Promise<{ id: string; sha1: string }[]> {
  const realRoot = await realpath(root);
  const rels: string[] = [];
  await walk(realRoot, realRoot, rels);
  const out: { id: string; sha1: string }[] = [];
  for (const rel of rels.sort()) {
    try {
      const buf = await readFile(join(realRoot, rel));
      out.push({ id: toId(rel), sha1: createHash("sha1").update(buf).digest("hex") });
    } catch {
      // 읽을 수 없는 파일은 건너뛴다
    }
  }
  return out;
}
