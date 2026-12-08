/**
 * 카드 → 문제 (docs/05 §3.1, §7, docs/06 §4.5, T18). 순수 함수만 둔다.
 *   read    앞면 단어, 답 읽기(로마자로 침). 훈음 힌트는 틀린 뒤에(또는 힌트를 보면)
 *   write   앞면 읽기 + 글자별 훈음 + 뜻, 답 표기(IME 확정 비교)
 *   meaning 앞면 단어(읽기), 네 지문 중 뜻 고르기
 *   hunum   앞면 한자, 네 지문 중 훈음 고르기. 오답은 같은 급수의 다른 훈음
 * 사전 자료는 서버가 QuizData로 모아 넘긴다. 지문 섞기는 rng로 받아 테스트에서 고정한다.
 */
import { type Card, type CardKind, parseKey } from "./srs.ts";

/** 문제에 쓰는 한자 정보(사전 KanjiRow의 일부) */
export type QuizKanji = {
  char: string;
  hunum: string[];
  on: string[];
  kun: string[];
  kanken: number | null;
  grade: number | null;
};

export type QuizData = {
  /** 상용한자. 훈음 힌트와 오답 지문 풀 */
  kanji: ReadonlyMap<string, QuizKanji>;
  /** 단어 열쇠 `표기|읽기` → 뜻 한 줄 */
  meanings: ReadonlyMap<string, string>;
  /** 뜻 오답 지문 풀(정답과 같은 문자열은 뺀다). 비면 meanings의 다른 뜻을 쓴다 */
  meaningPool?: readonly string[];
};

export type Question = {
  key: string;
  kind: CardKind;
  /** 앞면 큰 글자 */
  prompt: string;
  /** 앞면 아래 작은 글자(write: 뜻, meaning: 읽기). 없으면 "" */
  sub: string;
  /** 정답. read는 읽기(히라가나), write는 표기, meaning·hunum은 정답 지문 */
  answer: string;
  /** 고르기 문제의 지문 4개(지문이 모자라면 더 적다) */
  choices?: string[];
  /** choices 안 정답 위치(0부터) */
  answerIndex?: number;
  /** 글자별 훈음 `価 값 가`. read는 틀린 뒤·힌트에서만, write는 처음부터 보인다 */
  kanji: { char: string; hunum: string; on: string[]; kun: string[] }[];
  /** 덱이 붙인 태그. 답할 때 함께 보내면 카드에 남는다 */
  tags?: string[];
  /** 저장된 카드인가(false면 덱이 즉석으로 만든 새 카드) */
  stored: boolean;
  card: Card;
};

/** 0 이상 1 미만을 돌려주는 난수. 시드를 주면 같은 순서가 나온다(mulberry32) */
export type Rng = () => number;
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(xs: readonly T[], rng: Rng): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

const KANJI_RE = /[\p{Script=Han}々〆ヶ]/u;

/** 훈음 지문 문자열: ["볼 견", "뵈올 현"] → "볼 견 · 뵈올 현" */
export const hunumText = (k: Pick<QuizKanji, "hunum">) => k.hunum.join(" · ");

/** 단어 속 한자의 훈음(같은 글자는 한 번, 표에 없는 글자는 뺀다) */
export function kanjiHints(word: string, data: Pick<QuizData, "kanji">): Question["kanji"] {
  const seen = new Set<string>();
  const out: Question["kanji"] = [];
  for (const c of word) {
    if (!KANJI_RE.test(c) || seen.has(c)) continue;
    seen.add(c);
    const k = data.kanji.get(c);
    if (k) out.push({ char: c, hunum: hunumText(k), on: k.on, kun: k.kun });
  }
  return out;
}

/**
 * 훈음 오답 지문 3개. 같은 급수(없으면 같은 학년)의 다른 글자부터, 모자라면 가까운 급수, 그래도 모자라면 아무 글자.
 * 정답과 같은 훈음·같은 대표 훈(첫 낱말)은 피한다.
 */
export function hunumDistractors(target: QuizKanji, all: Iterable<QuizKanji>, rng: Rng, count = 3): string[] {
  const answer = hunumText(target);
  const head = (s: string) => s.split(/\s+/)[0] ?? s;
  const pool = [...all].filter((k) => k.char !== target.char && k.hunum.length > 0 && hunumText(k) !== answer);
  const dist = (k: QuizKanji) => {
    if (target.kanken !== null && k.kanken !== null) return Math.abs(k.kanken - target.kanken);
    if (target.grade !== null && k.grade !== null) return Math.abs(k.grade - target.grade);
    return 99;
  };
  // 같은 거리끼리는 섞고, 가까운 급수부터
  const ranked = shuffle(pool, rng).sort((a, b) => dist(a) - dist(b));
  const out: string[] = [];
  const heads = new Set([head(target.hunum[0] ?? "")]);
  for (const k of ranked) {
    const t = hunumText(k);
    if (out.includes(t) || heads.has(head(k.hunum[0] ?? ""))) continue;
    out.push(t);
    heads.add(head(k.hunum[0] ?? ""));
    if (out.length >= count) break;
  }
  return out;
}

/** 뜻 오답 지문. 풀에서 정답과 다른 것을 섞어 고른다. */
export function meaningDistractors(answer: string, pool: Iterable<string>, rng: Rng, count = 3): string[] {
  const uniq = [...new Set([...pool].filter((m) => m !== "" && m !== answer))];
  return shuffle(uniq, rng).slice(0, count);
}

/** 정답과 오답을 섞어 지문과 정답 위치를 만든다. */
function withChoices(q: Question, answer: string, wrong: string[], rng: Rng): Question {
  const choices = shuffle([answer, ...wrong], rng);
  return { ...q, answer, choices, answerIndex: choices.indexOf(answer) };
}

/**
 * 카드 하나를 문제로. 만들 수 없으면(열쇠가 틀림, 뜻·훈음 자료 없음, 지문이 하나도 없음) null.
 * opts.stored·tags는 덱이 알려 준다.
 */
export function buildQuestion(
  card: Card,
  data: QuizData,
  rng: Rng,
  opts: { stored?: boolean; tags?: string[] } = {},
): Question | null {
  const p = parseKey(card.key);
  if (!p) return null;
  const base = { key: card.key, kind: p.kind, stored: opts.stored ?? true, card, ...(opts.tags?.length ? { tags: opts.tags } : {}) };
  if (p.kind === "hunum") {
    const k = data.kanji.get(p.char);
    if (!k || k.hunum.length === 0) return null;
    const wrong = hunumDistractors(k, data.kanji.values(), rng);
    if (wrong.length === 0) return null;
    const q: Question = { ...base, prompt: p.char, sub: "", answer: "", kanji: [{ char: p.char, hunum: hunumText(k), on: k.on, kun: k.kun }] };
    return withChoices(q, hunumText(k), wrong, rng);
  }
  const wordKey = `${p.surface}|${p.reading}`;
  const meaning = data.meanings.get(wordKey) ?? "";
  const kanji = kanjiHints(p.surface, data);
  if (p.kind === "read") return { ...base, prompt: p.surface, sub: "", answer: p.reading, kanji };
  if (p.kind === "write") return { ...base, prompt: p.reading, sub: meaning, answer: p.surface, kanji };
  // meaning
  if (meaning === "") return null;
  const pool = data.meaningPool && data.meaningPool.length > 0
    ? data.meaningPool
    : [...data.meanings].filter(([k]) => k !== wordKey).map(([, v]) => v);
  const wrong = meaningDistractors(meaning, pool, rng);
  if (wrong.length === 0) return null;
  return withChoices({ ...base, prompt: p.surface, sub: p.reading, answer: "", kanji }, meaning, wrong, rng);
}

/** 여러 카드를 문제로. 만들 수 없는 카드는 빠진다. */
export function buildQuestions(
  items: readonly { card: Card; stored?: boolean; tags?: string[] }[],
  data: QuizData,
  rng: Rng,
): Question[] {
  const out: Question[] = [];
  for (const it of items) {
    const q = buildQuestion(it.card, data, rng, { stored: it.stored, tags: it.tags });
    if (q) out.push(q);
  }
  return out;
}

/** 단어에 상용한자 밖 글자가 없고 한자가 하나 이상 있는가(05 §2.2). kanji가 비면 한자가 있는지만 본다. */
export function isStudyWord(word: string, kanji: ReadonlyMap<string, QuizKanji>): boolean {
  let has = false;
  for (const c of word) {
    if (!KANJI_RE.test(c)) continue;
    has = true;
    if (kanji.size > 0 && !kanji.has(c)) return false;
  }
  return has;
}
