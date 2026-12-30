/**
 * 사용자 읽기 사전 (docs/06 §5.1, §5.2). dataDir/user-readings.json = {표기: 읽기}.
 * 읽기 채우기 순서: 루비 > 줄 읽기 파일 > 사용자 읽기 사전 > kuromoji (reading.ts fillLine).
 * 사전 내용의 해시(hash)를 읽기 캐시 열쇠에 넣어, 사전이 바뀌면 캐시가 다시 만들어진다.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { toHiragana } from "../core/kana.ts";
import { isKanji } from "../core/text.ts";
import { ValidationError } from "./store.ts";

export type UserReadings = Record<string, string>;

/** 찾기 쉽게 정리한 사전. byFirst: 첫 글자 → 표기 목록(긴 것 먼저). */
export type UserDict = {
  hash: string;
  entries: ReadonlyMap<string, string>;
  byFirst: ReadonlyMap<string, readonly string[]>;
};

export const userReadingsPath = (dataDir: string) => join(dataDir, "user-readings.json");

const READING_RE = /^[ぁ-ゖー]+$/u;
const MAX_SURFACE = 32;

/** 표기 검사: 앞뒤 공백을 지우고, 한자가 하나 이상 있어야 하며 공백·줄바꿈은 안 된다. */
export function validateSurface(v: unknown): string {
  if (typeof v !== "string") throw new ValidationError("표기가 문자열이 아닙니다");
  const s = v.trim();
  if (s === "" || [...s].length > MAX_SURFACE) throw new ValidationError(`표기는 1~${MAX_SURFACE}자입니다`);
  if (/[\s　]/u.test(s)) throw new ValidationError("표기에 공백을 넣을 수 없습니다");
  if (![...s].some(isKanji)) throw new ValidationError("표기에 한자가 있어야 합니다");
  return s;
}

/** 표기 → 읽기 객체를 찾기용 사전으로 만든다. 잘못된 항목은 버린다. */
export function compileUserDict(map: UserReadings): UserDict {
  const entries = new Map<string, string>();
  for (const [k, v] of Object.entries(map)) {
    if (typeof v !== "string") continue;
    let s: string;
    try {
      s = validateSurface(k);
    } catch {
      continue;
    }
    const r = toHiragana(v.trim());
    if (READING_RE.test(r)) entries.set(s, r);
  }
  const keys = [...entries.keys()].sort();
  const byFirst = new Map<string, string[]>();
  for (const k of keys) {
    const first = [...k][0]!;
    const list = byFirst.get(first) ?? [];
    list.push(k);
    byFirst.set(first, list);
  }
  for (const list of byFirst.values()) list.sort((a, b) => [...b].length - [...a].length);
  const hash =
    keys.length === 0
      ? "empty"
      : createHash("sha1")
          .update(keys.map((k) => `${k}\t${entries.get(k)}`).join("\n"))
          .digest("hex");
  return { hash, entries, byFirst };
}

export const EMPTY_USER_DICT: UserDict = compileUserDict({});

/** 파일 단위 캐시: 경로 → (mtime, 크기, 사전). 앱 밖에서 고쳐도 mtime이 바뀌면 다시 읽는다. */
const cache = new Map<string, { mtimeMs: number; size: number; dict: UserDict }>();

/** 사용자 읽기 사전을 읽는다. 파일이 없거나 깨졌으면 빈 사전. */
export async function loadUserDict(dataDir: string): Promise<UserDict> {
  const path = userReadingsPath(dataDir);
  let st;
  try {
    st = await stat(path);
  } catch {
    cache.delete(path);
    return EMPTY_USER_DICT;
  }
  const hit = cache.get(path);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.dict;
  let dict = EMPTY_USER_DICT;
  try {
    const raw = JSON.parse(await readFile(path, "utf8")) as unknown;
    if (raw && typeof raw === "object" && !Array.isArray(raw)) dict = compileUserDict(raw as UserReadings);
  } catch {
    // 깨진 파일 → 빈 사전 (덮어쓰지 않는다)
  }
  cache.set(path, { mtimeMs: st.mtimeMs, size: st.size, dict });
  return dict;
}

/** 사전을 객체로 (표기 가나다 순). */
export function toObject(dict: UserDict): UserReadings {
  const out: UserReadings = {};
  for (const k of [...dict.entries.keys()].sort()) out[k] = dict.entries.get(k)!;
  return out;
}

let writing: Promise<unknown> = Promise.resolve();

/**
 * 한 항목을 넣거나(reading) 지운다(null). 표기·읽기는 호출하는 쪽이 검사한다(validateSurface, validateReading).
 * 같은 프로세스 안의 쓰기는 차례로 한다.
 */
export function setUserReading(dataDir: string, surface: string, reading: string | null): Promise<UserDict> {
  const job = writing.then(async () => {
    const cur = toObject(await loadUserDict(dataDir));
    if (reading === null) delete cur[surface];
    else cur[surface] = reading;
    const path = userReadingsPath(dataDir);
    await mkdir(dataDir, { recursive: true });
    const tmp = `${path}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(cur, null, 1));
    await rename(tmp, path);
    cache.delete(path);
    return loadUserDict(dataDir);
  });
  writing = job.catch(() => {});
  return job;
}

/** 여러 항목을 기존 사전에 병합한다(서재 가져오기용). 잘못된 항목은 건너뛴다. */
export function mergeUserReadings(
  dataDir: string,
  incoming: UserReadings,
  overwrite: boolean,
): Promise<{ added: number; updated: number }> {
  const job = writing.then(async () => {
    const cur = toObject(await loadUserDict(dataDir));
    const parsed = compileUserDict(incoming);
    let added = 0;
    let updated = 0;
    for (const [k, v] of parsed.entries) {
      if (!(k in cur)) {
        cur[k] = v;
        added++;
      } else if (overwrite && cur[k] !== v) {
        cur[k] = v;
        updated++;
      }
    }
    if (added > 0 || updated > 0) {
      const path = userReadingsPath(dataDir);
      await mkdir(dataDir, { recursive: true });
      const tmp = `${path}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(cur, null, 1));
      await rename(tmp, path);
      cache.delete(path);
    }
    return { added, updated };
  });
  writing = job.catch(() => {});
  return job;
}
