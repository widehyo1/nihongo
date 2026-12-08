/**
 * 카드 저장 (docs/05 §5, docs/06 §9-4).
 *   dataDir/study/cards.json    상태 {version: 1, cards: {열쇠: Card}}
 *   dataDir/study/reviews.jsonl 기록. 한 줄에 하나
 *     답:       {ts, key, result, ms, typed}
 *     카드 넣기: {ts, op: "add", key, tags?}
 * cards.json은 reviews.jsonl을 처음부터 다시 돌려 만들 수 있다. 손상되면 로그로 복구한다.
 * 쓰기는 store.ts처럼 임시 파일 → rename. 같은 dataDir의 쓰기는 한 줄로 세운다.
 */
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Card, type ReviewResult, isDue, isNew, newCard, parseKey, schedule } from "../core/srs.ts";
import { ValidationError } from "./store.ts";

export type ReviewLine = { ts: string; key: string; result: ReviewResult; ms: number; typed: string };
export type AddLine = { ts: string; op: "add"; key: string; tags?: string[] };
export type LogLine = ReviewLine | AddLine;

export type ReviewInput = { key: string; result: ReviewResult; ms: number; typed: string };
export type AddInput = { key: string; tags?: string[] };

type CardsFile = { version: 1; cards: Record<string, Card> };

const studyDir = (dataDir: string) => join(dataDir, "study");
const cardsPath = (dataDir: string) => join(studyDir(dataDir), "cards.json");
const logPath = (dataDir: string) => join(studyDir(dataDir), "reviews.jsonl");

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// ---- 검사 ----

export function validateKey(v: unknown): string {
  if (typeof v !== "string" || parseKey(v) === null) throw new ValidationError(`카드 열쇠가 잘못되었습니다: ${String(v)}`);
  return v;
}

function validateTags(v: unknown): string[] | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || !v.every((t) => typeof t === "string" && t !== "")) throw new ValidationError("tags가 문자열 목록이 아닙니다");
  return v as string[];
}

export function validateAdd(v: unknown): AddInput {
  if (typeof v === "string") return { key: validateKey(v) };
  if (!isObj(v)) throw new ValidationError("카드가 객체가 아닙니다");
  const tags = validateTags(v.tags);
  return tags ? { key: validateKey(v.key), tags } : { key: validateKey(v.key) };
}

export function validateReview(v: unknown): ReviewInput {
  if (!isObj(v)) throw new ValidationError("답이 객체가 아닙니다");
  const key = validateKey(v.key);
  if (v.result !== 0 && v.result !== 1 && v.result !== 2) throw new ValidationError("result는 0·1·2 중 하나입니다");
  if (typeof v.ms !== "number" || !Number.isFinite(v.ms) || v.ms < 0) throw new ValidationError("ms가 0 이상의 수가 아닙니다");
  if (v.typed !== undefined && typeof v.typed !== "string") throw new ValidationError("typed가 문자열이 아닙니다");
  return { key, result: v.result, ms: v.ms, typed: (v.typed as string | undefined) ?? "" };
}

// ---- 로그 다시 돌리기 ----

function parseLogLine(line: string): LogLine | null {
  try {
    const v = JSON.parse(line) as unknown;
    if (!isObj(v) || typeof v.ts !== "string" || Number.isNaN(Date.parse(v.ts))) return null;
    if (typeof v.key !== "string" || parseKey(v.key) === null) return null;
    if (v.op === "add") return v as AddLine;
    if (v.result === 0 || v.result === 1 || v.result === 2) return v as ReviewLine;
    return null;
  } catch {
    return null;
  }
}

/** 기록으로 카드 상태를 만든다(순수). 넣기 줄 없이 답한 카드도 그때 만든다. */
export function replay(lines: LogLine[]): Record<string, Card> {
  const cards: Record<string, Card> = {};
  for (const l of lines) {
    const now = new Date(l.ts);
    const cur = cards[l.key];
    if ("op" in l) {
      cards[l.key] = cur ? withTags(cur, l.tags) : newCard(l.key, now, l.tags);
    } else {
      cards[l.key] = schedule(cur ?? newCard(l.key, now), l.result, now);
    }
  }
  return cards;
}

function withTags(c: Card, tags: string[] | undefined): Card {
  if (!tags || tags.length === 0) return c;
  const merged = [...new Set([...(c.tags ?? []), ...tags])];
  return merged.length === (c.tags?.length ?? 0) ? c : { ...c, tags: merged };
}

async function readLog(dataDir: string): Promise<LogLine[]> {
  let raw: string;
  try {
    raw = await readFile(logPath(dataDir), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  const out: LogLine[] = [];
  for (const line of raw.split("\n")) {
    if (line.trim() === "") continue;
    const l = parseLogLine(line);
    if (l) out.push(l); // 손상된 줄은 건너뛴다
  }
  return out;
}

/** 답 기록만 오래된 것부터. since(ISO)를 주면 그 뒤의 것만. missed 덱 등에 쓴다. */
export async function readReviews(dataDir: string, since?: string): Promise<ReviewLine[]> {
  const t = since ? Date.parse(since) : -Infinity;
  return (await readLog(dataDir)).filter((l): l is ReviewLine => !("op" in l) && Date.parse(l.ts) >= t);
}

// ---- 상태 파일 ----

async function loadCards(dataDir: string): Promise<Record<string, Card>> {
  let raw: string | null = null;
  try {
    raw = await readFile(cardsPath(dataDir), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  if (raw !== null) {
    try {
      const f = JSON.parse(raw) as CardsFile;
      if (f.version === 1 && isObj(f.cards)) return f.cards;
    } catch {
      // 손상 → 아래에서 로그로 다시 만든다
    }
  }
  const log = await readLog(dataDir);
  if (log.length === 0) return {};
  const cards = replay(log);
  await saveCards(dataDir, cards);
  return cards;
}

async function saveCards(dataDir: string, cards: Record<string, Card>): Promise<void> {
  await mkdir(studyDir(dataDir), { recursive: true });
  const path = cardsPath(dataDir);
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  const body: CardsFile = { version: 1, cards };
  await writeFile(tmp, JSON.stringify(body));
  await rename(tmp, path);
}

async function appendLog(dataDir: string, lines: LogLine[]): Promise<void> {
  if (lines.length === 0) return;
  await mkdir(studyDir(dataDir), { recursive: true });
  await appendFile(logPath(dataDir), lines.map((l) => JSON.stringify(l) + "\n").join(""));
}

/** 같은 dataDir의 읽기-고치기-쓰기를 차례로 돌린다. */
const queues = new Map<string, Promise<unknown>>();
function serial<T>(dataDir: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(dataDir) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  queues.set(dataDir, run.catch(() => undefined));
  return run;
}

// ---- 공개 함수 (다른 서버 모듈이 import 한다) ----

/**
 * 카드를 넣는다. 이미 있으면 상태는 그대로 두고 tags만 합친다.
 * 돌려주는 값: 넣은 열쇠 순서대로의 카드와 새로 만든 개수.
 */
export function addCards(dataDir: string, items: AddInput[], now = new Date()): Promise<{ added: number; cards: Card[] }> {
  return serial(dataDir, async () => {
    const cards = await loadCards(dataDir);
    const ts = now.toISOString();
    const log: AddLine[] = [];
    let added = 0;
    for (const it of items) {
      validateKey(it.key);
      const cur = cards[it.key];
      const next = cur ? withTags(cur, it.tags) : newCard(it.key, now, it.tags);
      if (!cur) added++;
      if (next !== cur) {
        cards[it.key] = next;
        log.push(it.tags && it.tags.length > 0 ? { ts, op: "add", key: it.key, tags: it.tags } : { ts, op: "add", key: it.key });
      }
    }
    if (log.length > 0) {
      await appendLog(dataDir, log); // 로그 먼저: 상태 쓰기 전에 죽어도 복구된다
      await saveCards(dataDir, cards);
    }
    return { added, cards: items.map((it) => cards[it.key]!) };
  });
}

/** keys를 주면 그 카드들만(없는 열쇠는 빠진다), 없으면 전부. */
export async function getCards(dataDir: string, keys?: string[]): Promise<Card[]> {
  const cards = await serial(dataDir, () => loadCards(dataDir));
  if (!keys) return Object.values(cards);
  return keys.map((k) => cards[k]).filter((c): c is Card => c !== undefined);
}

/** 답하기. 기록을 한 줄 덧붙이고 갱신된 카드를 돌려준다. 없던 카드면 만든다. */
export function review(dataDir: string, r: ReviewInput, now = new Date()): Promise<Card> {
  return serial(dataDir, async () => {
    validateKey(r.key);
    const cards = await loadCards(dataDir);
    const next = schedule(cards[r.key] ?? newCard(r.key, now), r.result, now);
    cards[r.key] = next;
    await appendLog(dataDir, [{ ts: now.toISOString(), key: r.key, result: r.result, ms: r.ms, typed: r.typed }]);
    await saveCards(dataDir, cards);
    return next;
  });
}

export type DueOptions = {
  /** 최대 개수(기본 20) */
  n?: number;
  now?: Date;
  /** 새 카드(아직 답하지 않은 카드)를 몇 개까지 섞을지(기본 n 전부 허용) */
  newLimit?: number;
  /** 덱이 고르는 조건(예: 태그) */
  filter?: (c: Card) => boolean;
};

/**
 * 복습 대상. 답한 적 있는 카드 중 시기가 된 것(오래 기다린 것부터)을 먼저,
 * 남는 자리에 새 카드(먼저 넣은 것부터)를 채운다.
 */
export async function due(dataDir: string, opts: DueOptions = {}): Promise<Card[]> {
  const now = opts.now ?? new Date();
  const n = opts.n ?? 20;
  const all = (await getCards(dataDir)).filter((c) => isDue(c, now) && (!opts.filter || opts.filter(c)));
  const old = all.filter((c) => !isNew(c)).sort((a, b) => Date.parse(a.due) - Date.parse(b.due));
  const fresh = all.filter(isNew).sort((a, b) => Date.parse(a.added) - Date.parse(b.added));
  const out = old.slice(0, n);
  const room = Math.min(n - out.length, opts.newLimit ?? Infinity);
  if (room > 0) out.push(...fresh.slice(0, room));
  return out;
}

// ---- 덱 도우미 (T18) ----

/**
 * 열쇠마다 저장된 카드를, 없으면 저장하지 않은 새 카드를 돌려준다(덱이 즉석으로 만드는 카드).
 * 새 카드는 답할 때(review) 비로소 저장된다. stored로 둘을 가른다.
 */
export async function peekCards(dataDir: string, items: AddInput[], now = new Date()): Promise<{ card: Card; stored: boolean; tags?: string[] }[]> {
  const cards = await serial(dataDir, () => loadCards(dataDir));
  return items.map((it) => {
    const cur = cards[it.key];
    const base = cur ? { card: cur, stored: true } : { card: newCard(it.key, now, it.tags), stored: false };
    return it.tags && it.tags.length > 0 ? { ...base, tags: it.tags } : base;
  });
}

/** 그 시각이 든 날의 0시(서버 시간대). 하루 새 카드 수 집계에 쓴다(05 §9-2). */
export function dayStart(now: Date): Date {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d;
}

/** 처음 답한 시각이 since 이후인 열쇠(= 그동안 새로 배운 카드). 오래된 순. */
export async function firstReviewedSince(dataDir: string, since: Date): Promise<string[]> {
  const first = new Map<string, number>();
  for (const l of await readReviews(dataDir)) if (!first.has(l.key)) first.set(l.key, Date.parse(l.ts));
  const t = since.getTime();
  return [...first].filter(([, ts]) => ts >= t).map(([k]) => k);
}
