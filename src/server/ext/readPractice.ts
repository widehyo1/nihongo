/**
 * 독음 연습 세션 기록 API (08-reading-practice-design.md §5).
 *   POST /api/read-practice/sessions          → { ok: true, session }
 *   GET  /api/read-practice/sessions[?id=...] → { sessions }
 * 저장 위치: dataDir/read-practice/sessions.jsonl (append-only JSONL).
 */
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type FuriganaMode,
  READING_RATINGS,
  type ReadingEvalRecord,
  type ReadingRating,
} from "../../core/readPractice.ts";
import { parseKey } from "../../core/srs.ts";
import { ValidationError } from "../store.ts";
import type { Register } from "./context.ts";

export type ReadPracticeSessionRecord = {
  ts: string;
  textId: string;
  title: string;
  sha1?: string;
  totalLines: number;
  reachedLine: number;
  completed: boolean;
  items: ReadingEvalRecord[];
};

const VALID_MODES = new Set<FuriganaMode>(["hidden", "selected", "all"]);
const VALID_RATINGS = new Set<ReadingRating>(READING_RATINGS);

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isNonNegInt = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= 0;

function sessionsPath(dataDir: string): string {
  return join(dataDir, "read-practice", "sessions.jsonl");
}

function validateItem(raw: unknown): ReadingEvalRecord {
  if (!isObj(raw)) throw new ValidationError("평가 항목이 객체가 아닙니다");
  if (!isNonNegInt(raw.line) || !isNonNegInt(raw.from) || !isNonNegInt(raw.to) || raw.to < raw.from) {
    throw new ValidationError("평가 항목의 줄·범위가 잘못되었습니다");
  }
  if (typeof raw.surface !== "string" || raw.surface === "") {
    throw new ValidationError("평가 항목의 표기가 비어 있습니다");
  }
  if (typeof raw.contextReading !== "string") {
    throw new ValidationError("평가 항목의 문맥 독음이 문자열이 아닙니다");
  }
  if (typeof raw.rating !== "string" || !VALID_RATINGS.has(raw.rating as ReadingRating)) {
    throw new ValidationError(`알 수 없는 평가 상태입니다: ${String(raw.rating)}`);
  }
  if (typeof raw.furiganaMode !== "string" || !VALID_MODES.has(raw.furiganaMode as FuriganaMode)) {
    throw new ValidationError(`알 수 없는 후리가나 모드입니다: ${String(raw.furiganaMode)}`);
  }
  if (typeof raw.furiganaShown !== "boolean") {
    throw new ValidationError("furiganaShown은 boolean이어야 합니다");
  }
  let cardKey: string | undefined;
  if (raw.cardKey !== undefined && raw.cardKey !== null && raw.cardKey !== "") {
    if (typeof raw.cardKey !== "string" || !parseKey(raw.cardKey)) {
      throw new ValidationError(`카드 열쇠가 잘못되었습니다: ${String(raw.cardKey)}`);
    }
    cardKey = raw.cardKey;
  }
  const at = typeof raw.at === "string" && !Number.isNaN(Date.parse(raw.at)) ? raw.at : new Date().toISOString();
  const out: ReadingEvalRecord = {
    line: raw.line,
    from: raw.from,
    to: raw.to,
    surface: raw.surface,
    contextReading: raw.contextReading,
    rating: raw.rating as ReadingRating,
    furiganaMode: raw.furiganaMode as FuriganaMode,
    furiganaShown: raw.furiganaShown,
    at,
  };
  if (typeof raw.basic === "string" && raw.basic.trim() !== "") out.basic = raw.basic.trim();
  if (typeof raw.basicReading === "string" && raw.basicReading.trim() !== "") out.basicReading = raw.basicReading.trim();
  if (cardKey) out.cardKey = cardKey;
  return out;
}

export function validateSession(raw: unknown, now = new Date()): ReadPracticeSessionRecord {
  if (!isObj(raw)) throw new ValidationError("세션 본문이 객체가 아닙니다");
  if (typeof raw.textId !== "string" || raw.textId.trim() === "") {
    throw new ValidationError("textId가 필요합니다");
  }
  if (typeof raw.title !== "string") throw new ValidationError("title이 문자열이 아닙니다");
  if (!isNonNegInt(raw.totalLines)) throw new ValidationError("totalLines가 0 이상의 정수가 아닙니다");
  if (!isNonNegInt(raw.reachedLine)) throw new ValidationError("reachedLine이 0 이상의 정수가 아닙니다");
  if (typeof raw.completed !== "boolean") throw new ValidationError("completed는 boolean이어야 합니다");
  if (!Array.isArray(raw.items)) throw new ValidationError("items 목록이 필요합니다");

  const ts =
    typeof raw.ts === "string" && !Number.isNaN(Date.parse(raw.ts))
      ? raw.ts
      : now.toISOString();
  const session: ReadPracticeSessionRecord = {
    ts,
    textId: raw.textId,
    title: raw.title,
    totalLines: raw.totalLines,
    reachedLine: raw.reachedLine,
    completed: raw.completed,
    items: raw.items.map(validateItem),
  };
  if (typeof raw.sha1 === "string" && raw.sha1 !== "") session.sha1 = raw.sha1;
  return session;
}

export async function appendReadPracticeSession(
  dataDir: string,
  session: ReadPracticeSessionRecord,
): Promise<void> {
  const path = sessionsPath(dataDir);
  await mkdir(join(dataDir, "read-practice"), { recursive: true });
  await appendFile(path, JSON.stringify(session) + "\n", "utf8");
}

export async function listReadPracticeSessions(
  dataDir: string,
  opts: { textId?: string; limit?: number } = {},
): Promise<ReadPracticeSessionRecord[]> {
  let raw: string;
  try {
    raw = await readFile(sessionsPath(dataDir), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  const out: ReadPracticeSessionRecord[] = [];
  for (const line of raw.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const parsed = JSON.parse(line) as ReadPracticeSessionRecord;
      if (parsed && typeof parsed.textId === "string" && Array.isArray(parsed.items)) {
        if (!opts.textId || parsed.textId === opts.textId) out.push(parsed);
      }
    } catch {
      // 손상된 줄은 건너뛴다
    }
  }
  out.reverse(); // 최신순
  return opts.limit ? out.slice(0, opts.limit) : out;
}

export const register: Register = (app, ctx) => {
  app.post("/api/read-practice/sessions", async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      throw new ValidationError("JSON이 아닙니다");
    }
    const session = validateSession(body);
    await appendReadPracticeSession(ctx.paths().dataDir, session);
    return c.json({ ok: true, session });
  });

  app.get("/api/read-practice/sessions", async (c) => {
    const textId = c.req.query("id") || undefined;
    const rawLimit = c.req.query("limit");
    let limit = 20;
    if (rawLimit !== undefined && rawLimit !== "") {
      const n = Number(rawLimit);
      if (!Number.isInteger(n) || n < 1 || n > 200) {
        throw new ValidationError("limit은 1~200 사이의 정수입니다");
      }
      limit = n;
    }
    const sessions = await listReadPracticeSessions(ctx.paths().dataDir, { textId, limit });
    return c.json({ sessions });
  });
};
