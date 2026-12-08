/**
 * 서재 폴더 조작 (docs/06 §4.1, §9-2).
 * - 원본은 파일 시스템이다. 폴더 = textsDir의 하위 디렉터리.
 * - 만들기·옮기기(이름 바꾸기 포함)·휴지통. 휴지통은 dataDir/trash/<시각-난수>/<원래 경로>로 옮긴다.
 * - 앱 안에서 옮기면 기록의 글 id를 바로 바꾸고, Finder에서 옮긴 것은 relinkRecords가 sha1로 잇는다.
 * - 경로 검사는 library.ts의 것을 쓴다(textsDir 밖, .., 밖을 가리키는 링크 거부).
 */
import { randomBytes } from "node:crypto";
import { cp, lstat, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  PathError,
  checkRelPath,
  hashTexts,
  isInside,
  isTextFile,
  readingIdOf,
  resolveFolderPath,
  resolveTextPath,
} from "./library.ts";
import { movedIdMap, relinkMovedTexts, rewriteTextIds } from "./store.ts";

/** 이미 있는 이름으로 만들거나 옮기려 할 때. 라우트에서 409로 돌려준다. */
export class FolderConflictError extends Error {}

export type EntryKind = "text" | "folder";
export type IdMap = (id: string) => string | undefined;

/**
 * 글 id로 묶인 다른 기록(단어장 문맥 등)도 따라 바꿔야 하는 모듈이 건다.
 * 앱 안 이동과 Finder 이동 잇기 모두 부른다. results.jsonl은 store.ts가 이미 바꾼 뒤다.
 */
type MoveHook = (dataDir: string, map: IdMap) => Promise<void>;
const hooks: MoveHook[] = [];
export function onTextIdsMoved(fn: MoveHook): void {
  hooks.push(fn);
}
async function runHooks(dataDir: string, map: IdMap): Promise<void> {
  for (const h of hooks) await h(dataDir, map);
}

const splitPath = (p: string) => {
  const i = p.lastIndexOf("/");
  return i < 0 ? { parent: "", name: p } : { parent: p.slice(0, i), name: p.slice(i + 1) };
};

/** 새로 만드는 이름의 규칙. 숨김(. 시작)·콜론·너무 긴 이름은 거부한다. */
function checkNewName(name: string): void {
  if (name.startsWith(".")) throw new PathError(`.으로 시작하는 이름은 쓸 수 없습니다: ${name}`);
  if (name.includes(":")) throw new PathError(`이름에 :를 쓸 수 없습니다: ${name}`);
  if (Buffer.byteLength(name) > 255) throw new PathError("이름이 너무 깁니다");
  if (name.trim() !== name || name === "") throw new PathError("이름 앞뒤에 빈칸을 둘 수 없습니다");
}

async function lstatOrNull(p: string) {
  try {
    return await lstat(p);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

/** 새 경로가 비어 있는지 본다. 대소문자만 바꾸는 이름 바꾸기(같은 파일)는 허용한다. */
async function ensureFree(dest: string, src: string | null, shown: string): Promise<void> {
  const d = await lstatOrNull(dest);
  if (!d) return;
  if (src) {
    const s = await lstat(src);
    if (s.ino === d.ino && s.dev === d.dev) return;
  }
  throw new FolderConflictError(`이미 있습니다: ${shown}`);
}

/** 원래 경로(링크 자체). 링크를 옮기면 링크가 옮겨지고 가리키는 대상은 그대로다. */
async function sourcePath(root: string, kind: EntryKind, path: string): Promise<string> {
  if (kind === "text") {
    await resolveTextPath(root, path); // 모양·존재·밖 링크 검사
  } else {
    if (path === "") throw new PathError("맨 위 폴더는 옮기거나 지울 수 없습니다");
    await resolveFolderPath(root, path);
  }
  const { parent, name } = splitPath(path);
  const p = join(await resolveFolderPath(root, parent), name);
  if (kind === "folder" && (await lstat(p)).isSymbolicLink()) throw new PathError(`링크 폴더는 다룰 수 없습니다: ${path}`);
  return p;
}

/** 다른 볼륨이면 rename이 안 되므로 복사 후 지운다. */
async function moveAcross(src: string, dest: string): Promise<void> {
  try {
    await rename(src, dest);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
    await cp(src, dest, { recursive: true, verbatimSymlinks: true, errorOnExist: true, force: false });
    await rm(src, { recursive: true, force: true });
  }
}

/** 폴더를 만든다. recursive가 아니면 부모가 있어야 하고 이미 있으면 충돌. */
export async function createFolder(root: string, path: string, opts: { recursive?: boolean } = {}): Promise<string> {
  checkRelPath(path);
  const parts = path.split("/");
  let cur = "";
  for (let i = 0; i < parts.length; i++) {
    const name = parts[i]!;
    const next = cur === "" ? name : `${cur}/${name}`;
    const last = i === parts.length - 1;
    const parentReal = await resolveFolderPath(root, cur);
    const p = join(parentReal, name);
    const st = await lstatOrNull(p);
    if (st) {
      if (last && !opts.recursive) throw new FolderConflictError(`이미 있습니다: ${next}`);
      await resolveFolderPath(root, next); // 폴더이고 밖을 가리키지 않는지
    } else {
      if (!last && !opts.recursive) throw new PathError(`상위 폴더가 없습니다: ${cur || "/"}`);
      checkNewName(name);
      await mkdir(p);
    }
    cur = next;
  }
  return path;
}

/** 가져오기(T7) 등에서 쓰는, 있으면 그대로 두고 없으면 만드는 폴더. */
export const ensureFolder = (root: string, path: string) => createFolder(root, path, { recursive: true });

export type MoveResult = { kind: EntryKind; from: string; to: string; records: number };

/**
 * 글이나 폴더를 옮긴다(이름 바꾸기 포함). to는 새 전체 경로(글이면 새 id, 폴더면 새 폴더 경로).
 * 새 부모 폴더는 있어야 한다. 글은 같은 이름의 .reading.txt도 함께 옮긴다.
 * 옮긴 뒤 기록의 글 id를 바꾼다 (docs/06 §4.1).
 */
export async function moveEntry(
  root: string,
  dataDir: string,
  kind: EntryKind,
  from: string,
  to: string,
): Promise<MoveResult> {
  const src = await sourcePath(root, kind, from);
  checkRelPath(to);
  const { parent, name } = splitPath(to);
  if (kind === "text" && !isTextFile(name)) throw new PathError(`txt 파일이 아님: ${to}`);
  if (kind === "folder" && (to === from || to.startsWith(`${from}/`))) {
    throw new PathError("폴더를 자기 안으로 옮길 수 없습니다");
  }
  if (name !== splitPath(from).name) checkNewName(name);
  const parentReal = await resolveFolderPath(root, parent);
  if (kind === "folder") {
    const srcReal = await resolveFolderPath(root, from);
    if (parentReal === srcReal || isInside(srcReal, parentReal)) throw new PathError("폴더를 자기 안으로 옮길 수 없습니다");
  }
  const dest = join(parentReal, name);
  if (from === to) return { kind, from, to, records: 0 };
  await ensureFree(dest, src, to);

  let companion: { src: string; dest: string } | null = null;
  if (kind === "text") {
    const rsrc = join(dirname(src), readingIdOf(splitPath(from).name));
    if (await lstatOrNull(rsrc)) {
      const rdest = join(parentReal, readingIdOf(name));
      await ensureFree(rdest, rsrc, readingIdOf(to));
      companion = { src: rsrc, dest: rdest };
    }
  }
  await rename(src, dest);
  if (companion) await rename(companion.src, companion.dest);

  const map = movedIdMap(kind, from, to);
  const records = await rewriteTextIds(dataDir, map);
  await runHooks(dataDir, map);
  return { kind, from, to, records };
}

export type TrashResult = { kind: EntryKind; path: string; trashed: string };

/**
 * 휴지통으로 옮긴다: dataDir/trash/<시각-난수>/<원래 경로>. 같은 칸에 .trash.json(원래 경로·시각)을 남긴다.
 * 기록은 그대로 둔다. Finder로 되살리면 같은 id면 그대로, 다른 곳이면 sha1로 다시 이어진다.
 */
export async function trashEntry(root: string, dataDir: string, kind: EntryKind, path: string): Promise<TrashResult> {
  const src = await sourcePath(root, kind, path);
  const now = new Date();
  const stamp = `${now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}-${randomBytes(3).toString("hex")}`;
  const slot = join(dataDir, "trash", stamp);
  const dest = join(slot, ...path.split("/"));
  await mkdir(dirname(dest), { recursive: true });
  await moveAcross(src, dest);
  if (kind === "text") {
    const rname = readingIdOf(splitPath(path).name);
    const rsrc = join(dirname(src), rname);
    if (await lstatOrNull(rsrc)) await moveAcross(rsrc, join(dirname(dest), rname));
  }
  await writeFile(join(slot, ".trash.json"), JSON.stringify({ kind, path, ts: now.toISOString() }, null, 1));
  return { kind, path, trashed: `trash/${stamp}/${path}` };
}

/**
 * Finder에서 옮긴 글의 기록을 잇는다 (docs/06 §4.1). 목록을 읽기 전에 부른다.
 * textsDir가 없으면 아무것도 하지 않는다.
 */
export async function relinkRecords(root: string, dataDir: string): Promise<{ from: string; to: string }[]> {
  let texts: { id: string; sha1: string }[];
  try {
    texts = await hashTexts(root);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  return relinkTexts(dataDir, texts);
}

/** 이미 sha1을 구한 글 목록으로 잇는다(GET /api/texts가 scanTexts 결과로 부른다). 훅도 부른다 */
export async function relinkTexts(dataDir: string, texts: { id: string; sha1?: string }[]): Promise<{ from: string; to: string }[]> {
  const pairs = await relinkMovedTexts(dataDir, texts);
  if (pairs.length > 0) {
    const m = new Map(pairs.map((p) => [p.from, p.to]));
    await runHooks(dataDir, (id) => m.get(id));
  }
  return pairs;
}
