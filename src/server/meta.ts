/**
 * 글 메타데이터 (docs/06 §5.1, §10 T4).
 * dataDir/meta/<sha1>.json 에 글 하나당 파일 하나. sha1로 묶어 파일을 옮겨도 따라간다.
 * 가사 본문은 넣지 않는다(본문은 textsDir에만, docs/04 §3).
 */
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

export type SourceKind = "vocadb" | "fandom" | "paste";

export type TextMeta = {
  version: 1;
  sha1: string;
  /** 저장할 때의 글 id (옮기면 낡을 수 있다. 실제 위치는 sha1로 찾는다) */
  textId?: string;
  source: SourceKind;
  /** VocaDB 곡 id (고른 곡) */
  vocadbSongId?: number;
  /** 가사를 가져온 원곡의 VocaDB 곡 id (커버를 골라 원곡을 따라갔을 때만) */
  vocadbOriginalId?: number;
  /** VocaDB 가사 id */
  vocadbLyricsId?: number;
  /** 곡 페이지 URL */
  url?: string;
  /** 가사 출처 이름·URL (VocaDB 가사의 source, url) */
  lyricsSource?: string;
  lyricsUrl?: string;
  /** 위키 등 라이선스 표기 (예: CC BY-SA) */
  license?: string;
  title?: string;
  /** P명 */
  producer?: string;
  /** 가수 */
  singers?: string[];
  /** 가져온 시각 (ISO 8601) */
  importedAt: string;
  tags: string[];
};

export class MetaError extends Error {}

const SHA1_RE = /^[0-9a-f]{40}$/;
const metaDir = (dataDir: string) => join(dataDir, "meta");

function metaPath(dataDir: string, sha1: string): string {
  if (!SHA1_RE.test(sha1)) throw new MetaError(`잘못된 sha1: ${sha1}`);
  return join(metaDir(dataDir), `${sha1}.json`);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const optStr = (v: unknown) => v === undefined || typeof v === "string";
const optId = (v: unknown) => v === undefined || (typeof v === "number" && Number.isInteger(v) && v > 0);
const strArr = (v: unknown) => Array.isArray(v) && v.every((s) => typeof s === "string");

/** 파일이나 요청에서 온 값을 검사한다. 모르는 칸은 버린다. */
export function validateMeta(v: unknown): TextMeta {
  if (!isObj(v)) throw new MetaError("메타데이터가 객체가 아닙니다");
  if (typeof v.sha1 !== "string" || !SHA1_RE.test(v.sha1)) throw new MetaError("sha1이 잘못되었습니다");
  if (v.source !== "vocadb" && v.source !== "fandom" && v.source !== "paste") throw new MetaError("source가 잘못되었습니다");
  if (typeof v.importedAt !== "string" || Number.isNaN(Date.parse(v.importedAt))) throw new MetaError("importedAt이 잘못되었습니다");
  for (const k of ["textId", "url", "lyricsSource", "lyricsUrl", "license", "title", "producer"] as const) {
    if (!optStr(v[k])) throw new MetaError(`${k}가 문자열이 아닙니다`);
  }
  for (const k of ["vocadbSongId", "vocadbOriginalId", "vocadbLyricsId"] as const) {
    if (!optId(v[k])) throw new MetaError(`${k}가 양의 정수가 아닙니다`);
  }
  if (v.singers !== undefined && !strArr(v.singers)) throw new MetaError("singers가 문자열 목록이 아닙니다");
  if (v.tags !== undefined && !strArr(v.tags)) throw new MetaError("tags가 문자열 목록이 아닙니다");
  const m: TextMeta = {
    version: 1,
    sha1: v.sha1,
    source: v.source,
    importedAt: v.importedAt,
    tags: [...new Set(((v.tags as string[] | undefined) ?? []).map((t) => t.trim()).filter((t) => t !== ""))],
  };
  for (const k of ["textId", "url", "lyricsSource", "lyricsUrl", "license", "title", "producer"] as const) {
    if (typeof v[k] === "string" && v[k] !== "") m[k] = v[k];
  }
  for (const k of ["vocadbSongId", "vocadbOriginalId", "vocadbLyricsId"] as const) {
    if (typeof v[k] === "number") m[k] = v[k];
  }
  if (v.singers !== undefined) m.singers = v.singers as string[];
  return m;
}

/** 없으면 null. 손상된 파일도 null(목록을 막지 않는다). */
export async function readMeta(dataDir: string, sha1: string): Promise<TextMeta | null> {
  const path = metaPath(dataDir, sha1);
  try {
    return validateMeta(JSON.parse(await readFile(path, "utf8")));
  } catch (e) {
    if (e instanceof MetaError || e instanceof SyntaxError) return null;
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

/** 통째로 쓴다(임시 파일 → rename). */
export async function writeMeta(dataDir: string, meta: TextMeta): Promise<TextMeta> {
  const m = validateMeta(meta);
  const path = metaPath(dataDir, m.sha1);
  await mkdir(metaDir(dataDir), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(m, null, 2)}\n`);
  await rename(tmp, path);
  return m;
}

/** 일부 칸만 바꾼다. 없는 글이면 MetaError. */
export async function updateMeta(
  dataDir: string,
  sha1: string,
  patch: Partial<Omit<TextMeta, "version" | "sha1">>,
): Promise<TextMeta> {
  const cur = await readMeta(dataDir, sha1);
  if (!cur) throw new MetaError(`메타데이터 없음: ${sha1}`);
  return writeMeta(dataDir, { ...cur, ...patch, version: 1, sha1 });
}

/** 메타데이터 전부. 손상된 파일은 건너뛴다. */
export async function listMeta(dataDir: string): Promise<TextMeta[]> {
  let names: string[];
  try {
    names = await readdir(metaDir(dataDir));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  const out: TextMeta[] = [];
  for (const n of names.sort()) {
    const m = /^([0-9a-f]{40})\.json$/.exec(n);
    if (!m) continue;
    const meta = await readMeta(dataDir, m[1]!);
    if (meta) out.push(meta);
  }
  return out;
}
