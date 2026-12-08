/**
 * 카드와 간격 반복 (docs/05 §4, docs/06 §9-4).
 * 단어장과 한자 학습이 한 카드 체계를 쓴다. 카드 열쇠가 곧 문제 내용이다.
 *   read:価格|かかく    단어 읽기(로마자로 침)
 *   write:価格|かかく   표기(IME로 침)
 *   meaning:価格|かかく 뜻 고르기
 *   hunum:価            한자 훈음 고르기
 * 단어 부분 `기본형|읽기`는 06 §5.2의 단어 열쇠와 같다.
 * 이 파일은 순수 함수만 둔다. 저장은 src/server/cards.ts.
 */
import { toHiragana } from "./kana.ts";

export const CARD_KINDS = ["read", "write", "meaning", "hunum"] as const;
export type CardKind = (typeof CARD_KINDS)[number];

/** 0 틀림, 1 늦음(맞았지만 오래 걸림 또는 힌트 봄), 2 맞음 */
export type ReviewResult = 0 | 1 | 2;

export type Card = {
  key: string;
  kind: CardKind;
  /** 카드를 넣은 시각(ISO) */
  added: string;
  /** 다음 복습 시각(ISO). 새 카드는 added와 같다 */
  due: string;
  /** 지금 간격(일). 0이면 아직 답한 적 없음 */
  interval: number;
  ease: number;
  /** 연속으로 맞은 횟수. 틀리면 0. 1일 → 3일 → 간격 × ease 사다리에 쓴다 */
  reps: number;
  /** 틀린 횟수 */
  lapses: number;
  /** 마지막으로 답한 시각(ISO). 새 카드는 없음 */
  last?: string;
  /** 카드가 속한 묶음(예: "vocab", "text:<글 id>", "missed"). 덱 구성에 쓴다 */
  tags?: string[];
};

export const INITIAL_EASE = 2.5;
export const MIN_EASE = 1.3;
const MINUTE = 1 / (24 * 60);
/** 틀렸을 때 간격(일) = 10분 */
export const LAPSE_INTERVAL = 10 * MINUTE;
const DAY_MS = 24 * 60 * 60 * 1000;

export type ParsedKey =
  | { kind: "read" | "write" | "meaning"; surface: string; reading: string }
  | { kind: "hunum"; char: string };

/** 카드 열쇠를 나눈다. 형식이 틀리면 null. 읽기는 히라가나·ー만 받는다. */
export function parseKey(key: string): ParsedKey | null {
  const i = key.indexOf(":");
  if (i < 0) return null;
  const kind = key.slice(0, i);
  const body = key.slice(i + 1);
  if (kind === "hunum") {
    const chars = [...body];
    if (chars.length !== 1 || !/\p{Script=Han}/u.test(body)) return null;
    return { kind, char: body };
  }
  if (kind !== "read" && kind !== "write" && kind !== "meaning") return null;
  const parts = body.split("|");
  if (parts.length !== 2) return null;
  const [surface, reading] = parts as [string, string];
  if (surface.trim() === "" || surface !== surface.trim()) return null;
  if (!/^[ぁ-ゖー]+$/u.test(reading)) return null;
  return { kind, surface, reading };
}

/** 열쇠를 만든다. 읽기의 가타카나는 히라가나로 바꾼다. */
export function makeKey(kind: CardKind, surface: string, reading?: string): string {
  if (kind === "hunum") return `hunum:${surface}`;
  return `${kind}:${surface}|${toHiragana(reading ?? "")}`;
}

export function newCard(key: string, now: Date, tags?: string[]): Card {
  const p = parseKey(key);
  if (!p) throw new Error(`카드 열쇠가 잘못되었습니다: ${key}`);
  const ts = now.toISOString();
  const c: Card = { key, kind: p.kind, added: ts, due: ts, interval: 0, ease: INITIAL_EASE, reps: 0, lapses: 0 };
  if (tags && tags.length > 0) c.tags = [...new Set(tags)];
  return c;
}

/**
 * 답 하나로 카드 상태를 갱신한다 (docs/05 §4). 원래 카드는 바꾸지 않는다.
 * - 틀림: 간격 10분, ease −0.2(최소 1.3), reps 0, lapses +1
 * - 늦음: 간격 × 1.2 (최소 10분). reps는 그대로
 * - 맞음: reps 0 → 1일, 1 → 3일, 그 뒤 간격 × ease. reps +1
 */
export function schedule(card: Card, result: ReviewResult, now: Date): Card {
  const next: Card = { ...card, last: now.toISOString() };
  if (result === 0) {
    next.interval = LAPSE_INTERVAL;
    next.ease = Math.max(MIN_EASE, round2(card.ease - 0.2));
    next.reps = 0;
    next.lapses = card.lapses + 1;
  } else if (result === 1) {
    next.interval = Math.max(LAPSE_INTERVAL, card.interval * 1.2);
  } else {
    next.interval = card.reps === 0 ? 1 : card.reps === 1 ? 3 : card.interval * card.ease;
    next.reps = card.reps + 1;
  }
  next.due = new Date(now.getTime() + next.interval * DAY_MS).toISOString();
  return next;
}

const round2 = (x: number) => Math.round(x * 100) / 100;

/**
 * 늦음 판정 (docs/05 §4). 답의 최소 타수(unitStrokes 합)를 걸린 시간으로 나눈 kpm이
 * 평소 kpm의 절반 아래면 늦다. 평소 kpm을 모르면(0 이하) 늦지 않은 것으로 본다.
 */
export function isSlow(strokes: number, ms: number, usualKpm: number): boolean {
  if (!(usualKpm > 0) || !(strokes > 0)) return false;
  if (!(ms > 0)) return false;
  const kpm = strokes / (ms / 60000);
  return kpm < usualKpm / 2;
}

/** 맞음·힌트·속도로 결과를 정한다. 고르기 문제는 strokes를 0으로 주면 속도를 보지 않는다. */
export function gradeAnswer(a: { correct: boolean; hinted?: boolean; strokes: number; ms: number; usualKpm: number }): ReviewResult {
  if (!a.correct) return 0;
  if (a.hinted || isSlow(a.strokes, a.ms, a.usualKpm)) return 1;
  return 2;
}

/** 복습 시기가 됐는가. 새 카드도 넣은 순간부터 대상이다. */
export const isDue = (card: Card, now: Date) => Date.parse(card.due) <= now.getTime();
export const isNew = (card: Card) => card.last === undefined;
