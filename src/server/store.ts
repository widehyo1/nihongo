/**
 * 연습 기록 (docs/02 §6, docs/03 M5).
 * dataDir/results.jsonl에 한 번 연습할 때마다 한 줄씩 덧붙인다.
 * 이어 칠 위치는 따로 저장하지 않고, 글별 마지막 기록의 next_line에서 구한다.
 */
import { appendFile, mkdir, readFile } from "node:fs/promises";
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

export async function appendResult(dataDir: string, r: ResultRecord): Promise<void> {
  await mkdir(dataDir, { recursive: true });
  await appendFile(resultsPath(dataDir), JSON.stringify(r) + "\n");
}

export type TextSummary = {
  plays: number;
  best?: { kpm: number; accuracy: number; ts: string };
  progress?: { sha1: string; nextLine: number; nextSeg: number; completed: boolean; ts: string };
};

export async function readSummaries(dataDir: string): Promise<Map<string, TextSummary>> {
  const out = new Map<string, TextSummary>();
  let raw: string;
  try {
    raw = await readFile(resultsPath(dataDir), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return out;
    throw e;
  }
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
