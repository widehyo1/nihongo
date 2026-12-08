/**
 * 연습 기록 (docs/02 §6, docs/03 M5).
 * dataDir/results.jsonl에 한 번 연습할 때마다 한 줄씩 덧붙인다.
 * 이어 칠 위치는 따로 저장하지 않고, 글별 마지막 기록의 next_line에서 구한다.
 * 글을 옮기면 기록의 글 id(text)를 바꾼다 (docs/06 §4.1): 앱 안 이동은 rewriteTextIds,
 * 앱 밖(Finder) 이동은 relinkMovedTexts가 sha1로 짝지어 잇는다.
 */
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

export type ResultRecord = {
  ts: string;
  text: string;
  text_sha1: string;
  mode: "free" | "test";
  input: "romaji" | "ime";
  /** 시작한 원문 줄 번호(0부터) */
  from_line: number;
  /** 다음에 이어 칠 원문 줄 번호. 끝까지 쳤으면 0 */
  next_line: number;
  /** next_line 줄 안에서 이어 칠 Segment 번호(긴 문단 중간에서 그만둔 경우). 없으면 0 */
  next_seg?: number;
  completed: boolean;
  elapsed_ms: number;
  kpm: number;
  cpm: number;
  accuracy: number;
  lines_done: number;
  typos: Record<string, number>;
};

export class ValidationError extends Error {}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0;

export function validateResult(v: unknown): ResultRecord {
  if (!isObj(v)) throw new ValidationError("기록이 객체가 아닙니다");
  const strs = ["ts", "text", "text_sha1"] as const;
  for (const k of strs) if (typeof v[k] !== "string" || v[k] === "") throw new ValidationError(`${k}가 문자열이 아닙니다`);
  if (v.mode !== "free" && v.mode !== "test") throw new ValidationError("mode가 잘못되었습니다");
  if (v.input !== "romaji" && v.input !== "ime") throw new ValidationError("input이 잘못되었습니다");
  const nums = ["from_line", "next_line", "elapsed_ms", "kpm", "cpm", "accuracy", "lines_done"] as const;
  for (const k of nums) if (!num(v[k])) throw new ValidationError(`${k}가 0 이상의 수가 아닙니다`);
  if (v.next_seg !== undefined && !num(v.next_seg)) throw new ValidationError("next_seg가 0 이상의 수가 아닙니다");
  if (typeof v.completed !== "boolean") throw new ValidationError("completed가 참/거짓이 아닙니다");
  if (!isObj(v.typos) || !Object.values(v.typos).every(num)) throw new ValidationError("typos가 잘못되었습니다");
  const r = v as ResultRecord;
  return {
    ts: r.ts, text: r.text, text_sha1: r.text_sha1, mode: r.mode, input: r.input,
    from_line: r.from_line, next_line: r.next_line, next_seg: r.next_seg ?? 0, completed: r.completed, elapsed_ms: r.elapsed_ms,
    kpm: r.kpm, cpm: r.cpm, accuracy: r.accuracy, lines_done: r.lines_done, typos: r.typos,
  };
}

const resultsPath = (dataDir: string) => join(dataDir, "results.jsonl");

/**
 * results.jsonl을 다시 쓰는 동안 덧붙이기가 끼어들어 사라지지 않게 같은 프로세스 안에서 차례로 실행한다.
 * 서버는 한 프로세스이므로 이것으로 충분하다.
 */
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

export function appendResult(dataDir: string, r: ResultRecord): Promise<void> {
  return serial(async () => {
    await mkdir(dataDir, { recursive: true });
    await appendFile(resultsPath(dataDir), JSON.stringify(r) + "\n");
  });
}

async function readRaw(dataDir: string): Promise<string | null> {
  try {
    return await readFile(resultsPath(dataDir), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

/** 바뀐 줄만 고쳐 원자적으로 다시 쓴다(임시 파일 → rename). 손상된 줄은 그대로 둔다. 바꾼 줄 수를 돌려준다. */
async function rewriteUnlocked(dataDir: string, map: (id: string) => string | undefined): Promise<number> {
  const raw = await readRaw(dataDir);
  if (raw === null) return 0;
  let changed = 0;
  const out = raw.split("\n").map((line) => {
    if (line.trim() === "") return line;
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return line;
    }
    if (typeof obj.text !== "string") return line;
    const next = map(obj.text);
    if (next === undefined || next === obj.text) return line;
    changed++;
    return JSON.stringify({ ...obj, text: next });
  });
  if (changed === 0) return 0;
  const path = resultsPath(dataDir);
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, out.join("\n"));
  await rename(tmp, path);
  return changed;
}

/**
 * 기록의 글 id를 바꾼다 (앱 안에서 글·폴더를 옮기거나 이름을 바꿀 때, docs/06 §4.1).
 * map이 undefined를 돌려주면 그 기록은 그대로 둔다.
 */
export function rewriteTextIds(dataDir: string, map: (id: string) => string | undefined): Promise<number> {
  return serial(() => rewriteUnlocked(dataDir, map));
}

/** 글 하나 또는 폴더 하나를 옮겼을 때의 id 대응. kind가 folder면 그 아래 모든 글. */
export function movedIdMap(kind: "text" | "folder", from: string, to: string): (id: string) => string | undefined {
  if (kind === "text") return (id) => (id === from ? to : undefined);
  const pre = `${from}/`;
  return (id) => (id.startsWith(pre) ? `${to}/${id.slice(pre.length)}` : undefined);
}

/**
 * 앱 밖(Finder)에서 옮긴 글의 기록을 잇는다 (docs/06 §4.1, §9-2).
 * "기록에는 있는데 그 id의 글이 없고, 같은 sha1의 글이 다른 id로 하나만 있는" 경우 기록 id를 그 글로 바꾼다.
 * sha1은 그 id의 마지막 기록 것을 먼저 보고, 못 찾으면 그 id 기록에 나온 다른 sha1도 본다.
 * 후보가 둘 이상이면(복사본) 어느 쪽인지 모르므로 잇지 않는다. 이은 쌍을 돌려준다.
 */
export function relinkMovedTexts(
  dataDir: string,
  texts: { id: string; sha1?: string }[],
): Promise<{ from: string; to: string }[]> {
  return serial(async () => {
    const raw = await readRaw(dataDir);
    if (raw === null) return [];
    const existing = new Set(texts.map((t) => t.id));
    const bySha = new Map<string, string[]>();
    for (const t of texts) if (t.sha1) bySha.set(t.sha1, [...(bySha.get(t.sha1) ?? []), t.id]);
    // 없는 id → 기록에 나온 sha1들(나중 것이 앞)
    const orphans = new Map<string, string[]>();
    for (const line of raw.split("\n")) {
      if (line.trim() === "") continue;
      let r: { text?: unknown; text_sha1?: unknown };
      try {
        r = JSON.parse(line) as typeof r;
      } catch {
        continue;
      }
      if (typeof r.text !== "string" || typeof r.text_sha1 !== "string" || existing.has(r.text)) continue;
      const shas = orphans.get(r.text) ?? [];
      orphans.set(r.text, [r.text_sha1, ...shas.filter((s) => s !== r.text_sha1)]);
    }
    const pairs = new Map<string, string>();
    for (const [id, shas] of orphans) {
      for (const sha of shas) {
        const cands = bySha.get(sha) ?? [];
        if (cands.length === 1) {
          pairs.set(id, cands[0]!);
          break;
        }
        if (cands.length > 1) break; // 복사본이 여럿이면 잇지 않는다
      }
    }
    if (pairs.size === 0) return [];
    await rewriteUnlocked(dataDir, (id) => pairs.get(id));
    return [...pairs].map(([from, to]) => ({ from, to }));
  });
}

export type TextSummary = {
  plays: number;
  best?: { kpm: number; accuracy: number; ts: string };
  progress?: { sha1: string; nextLine: number; nextSeg: number; completed: boolean; ts: string };
};

export async function readSummaries(dataDir: string): Promise<Map<string, TextSummary>> {
  const out = new Map<string, TextSummary>();
  const raw = await readRaw(dataDir);
  if (raw === null) return out;
  for (const line of raw.split("\n")) {
    if (line.trim() === "") continue;
    let r: ResultRecord;
    try {
      r = validateResult(JSON.parse(line));
    } catch {
      continue; // 손상된 줄은 건너뛴다
    }
    const s = out.get(r.text) ?? { plays: 0 };
    s.plays++;
    if (r.lines_done > 0 && (!s.best || r.kpm > s.best.kpm)) s.best = { kpm: r.kpm, accuracy: r.accuracy, ts: r.ts };
    s.progress = { sha1: r.text_sha1, nextLine: r.next_line, nextSeg: r.next_seg ?? 0, completed: r.completed, ts: r.ts };
    out.set(r.text, s);
  }
  return out;
}
