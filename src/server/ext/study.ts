/**
 * 카드·간격 반복 API (docs/05 §4~§6, docs/06 §9-4, T16).
 *   POST /api/study/cards   {cards: [{key, tags?}]} 또는 {keys: [..], tags?} → {added, cards}
 *   GET  /api/study/cards?keys=a,b  (keys 없으면 전부) → {cards}
 *   POST /api/study/review  {key, result, ms, typed} → 갱신된 카드
 *   GET  /api/study/due?n=20&deck=due → {deck, cards}
 * 덱은 아래 decks 표에 이름(':' 앞부분)으로 더한다(T18: text:, kanken:, missed 등).
 */
import type { Hono } from "hono";
import type { Card } from "../../core/srs.ts";
import { type DueOptions, type AddInput, addCards, due, getCards, review, validateAdd, validateReview } from "../cards.ts";
import { ValidationError } from "../store.ts";
import type { ExtContext, Register } from "./context.ts";

export { addCards, due, getCards, readReviews, review } from "../cards.ts";

/** 덱 하나가 카드를 고르는 방법. arg는 'text:<글 id>'의 '<글 id>' 부분(없으면 ""). */
export type Deck = (q: { arg: string; n: number; now: Date; dataDir: string; ctx: ExtContext }) => Promise<Card[]>;

/** 덱 표. 뒤 작업이 여기에 줄을 더한다. */
export const decks: Record<string, Deck> = {
  /** 시기가 된 카드 전부(기본) */
  due: ({ n, now, dataDir }) => due(dataDir, { n, now }),
  /** 태그가 붙은 카드 중 시기가 된 것. 'tag:vocab' */
  tag: ({ arg, n, now, dataDir }) => due(dataDir, { n, now, filter: (c) => c.tags?.includes(arg) ?? false }),
};

/** 'text:天気.txt' → 덱 함수와 인자. 모르는 덱이면 ValidationError. */
export function resolveDeck(spec: string): { deck: Deck; arg: string } {
  const i = spec.indexOf(":");
  const name = i < 0 ? spec : spec.slice(0, i);
  const arg = i < 0 ? "" : spec.slice(i + 1);
  const deck = Object.hasOwn(decks, name) ? decks[name] : undefined;
  if (!deck) throw new ValidationError(`모르는 덱입니다: ${spec}`);
  return { deck, arg };
}

const parseN = (v: string | undefined, def = 20) => {
  if (v === undefined || v === "") return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 1000) throw new ValidationError("n은 1~1000 사이의 정수입니다");
  return n;
};

async function jsonBody(c: { req: { json(): Promise<unknown> } }): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new ValidationError("JSON이 아닙니다");
  }
}

export const register: Register = (app: Hono, ctx: ExtContext) => {
  app.post("/api/study/cards", async (c) => {
    const body = await jsonBody(c);
    let items: AddInput[];
    if (typeof body === "object" && body !== null && Array.isArray((body as { cards?: unknown }).cards)) {
      items = (body as { cards: unknown[] }).cards.map(validateAdd);
    } else if (typeof body === "object" && body !== null && Array.isArray((body as { keys?: unknown }).keys)) {
      const b = body as { keys: unknown[]; tags?: unknown };
      items = b.keys.map((key) => validateAdd({ key, tags: b.tags }));
    } else {
      throw new ValidationError("cards 또는 keys 목록이 필요합니다");
    }
    return c.json(await addCards(ctx.paths().dataDir, items));
  });

  app.get("/api/study/cards", async (c) => {
    const raw = c.req.queries("keys");
    const keys = raw?.flatMap((s) => s.split(",")).filter((s) => s !== "");
    return c.json({ cards: await getCards(ctx.paths().dataDir, keys) });
  });

  app.post("/api/study/review", async (c) => {
    const r = validateReview(await jsonBody(c));
    return c.json(await review(ctx.paths().dataDir, r));
  });

  app.get("/api/study/due", async (c) => {
    const spec = c.req.query("deck") || "due";
    const { deck, arg } = resolveDeck(spec);
    const cards = await deck({ arg, n: parseN(c.req.query("n")), now: new Date(), dataDir: ctx.paths().dataDir, ctx });
    return c.json({ deck: spec, cards });
  });
};

export type { DueOptions };
