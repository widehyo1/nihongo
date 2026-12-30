/**
 * 연습 세션 상태 기계 (원본 01 §5.2~5.6, docs/03 §5.3).
 *
 * 순수 함수다. 시간은 dispatch/snapshot의 now 인자로 받는다.
 * lines는 화면 줄 나누기(layout)를 마친 줄 목록이다.
 */
import { isAsciiPrintable, isHiragana } from "./kana.ts";
import { type UnitState, judgeLine } from "./judge.ts";
import { type LineTally, ZERO_TALLY, accuracy, addTally, perMinute, unitStrokes } from "./metrics.ts";
import { DEFAULT_PUNCT, EMPTY, type RomajiState, backspace, feed, feedLiteral, flush } from "./romaji.ts";
import { type Target, normalizeImeText } from "./text.ts";

export type Mode = "free" | "test";
/** romaji: 로마자 직접 입력(모드 B), ime: IME 확정 비교(모드 A) */
export type InputMode = "romaji" | "ime";

export type SessionOptions = {
  linesPerPage: number;
  mode: Mode;
  testMs: number;
  punct?: Readonly<Record<string, string>>;
  inputMode?: InputMode;
  /** true(기본): Enter로만 줄을 넘긴다. false: 줄을 채운 뒤 Space로도 넘긴다(원본, 로마자 모드). */
  enterOnly?: boolean;
  /** true: 줄의 마지막 글자가 확정되면 자동으로 다음 줄. */
  autoAdvance?: boolean;
};

export type Session = {
  readonly lines: readonly Target[];
  readonly strokes: readonly (readonly number[])[];
  readonly opts: Required<SessionOptions>;
  readonly lineIdx: number;
  readonly input: RomajiState;
  /** 끝난 줄의 확정 입력과 판정. 쪽 안에서 다시 보여 주는 데 쓴다. */
  readonly history: readonly { typed: readonly string[]; states: readonly UnitState[] }[];
  readonly done: LineTally;
  readonly startedAt: number | null;
  readonly finishedAt: number | null;
  /** 일시 정지 시각(쪽마다 결과 보기). 멈춘 시간은 경과 시간에서 뺀다. */
  readonly pausedAt: number | null;
  readonly pausedMs: number;
};

export type SessionEvent =
  | { type: "key"; key: string }
  | { type: "commit"; text: string }
  | { type: "backspace" }
  | { type: "enter" }
  | { type: "tick" }
  | { type: "pause" }
  | { type: "resume" }
  | { type: "abort" };

export function createSession(lines: readonly Target[], opts: SessionOptions): Session {
  const full: Required<SessionOptions> = {
    punct: DEFAULT_PUNCT,
    inputMode: "romaji",
    enterOnly: true,
    autoAdvance: false,
    ...opts,
  };
  return {
    lines,
    strokes: lines.map((l) => l.strokes ?? unitStrokes(l.units, full.punct)),
    opts: full,
    lineIdx: 0,
    input: EMPTY,
    history: [],
    done: ZERO_TALLY,
    startedAt: null,
    finishedAt: lines.length === 0 ? 0 : null,
    pausedAt: null,
    pausedMs: 0,
  };
}

/** 시작부터 now까지 멈춘 시간을 뺀 경과 ms. */
function elapsedAt(s: Session, now: number): number {
  if (s.startedAt === null) return 0;
  const paused = s.pausedMs + (s.pausedAt !== null ? Math.max(0, now - s.pausedAt) : 0);
  return Math.max(0, now - s.startedAt - paused);
}

function currentTarget(s: Session): Target {
  return s.lines[s.lineIdx]!;
}

function judgeCurrent(s: Session, input: RomajiState = s.input) {
  // IME 모드에서는 조합 중 문자열을 판정하지 않는다(확정된 글자만 비교).
  const pending = s.opts.inputMode === "ime" ? "" : input.pending;
  return judgeLine(currentTarget(s).units, input.committed, pending, s.opts.punct, s.strokes[s.lineIdx]);
}

function timedOut(s: Session, now: number): boolean {
  return s.opts.mode === "test" && s.startedAt !== null && elapsedAt(s, now) >= s.opts.testMs;
}

/**
 * 끝낸다. 치던 줄이 있으면(시간 종료·중단) 그 입력까지 집계에 넣는다. lineIdx는 그대로 두어
 * 끝까지 쳤는지(completed)와 이어 칠 위치가 바뀌지 않게 한다.
 */
function finish(s: Session, now: number): Session {
  let end = now;
  if (s.opts.mode === "test" && s.startedAt !== null) end = Math.min(now, now - (elapsedAt(s, now) - s.opts.testMs));
  if (s.pausedAt !== null) s = { ...s, pausedMs: s.pausedMs + Math.max(0, end - s.pausedAt), pausedAt: null };
  if (s.lineIdx < s.lines.length && (s.input.committed.length > 0 || s.input.pending !== "")) {
    const flushed = s.opts.inputMode === "ime" ? s.input : flush(s.input);
    const j = judgeCurrent(s, flushed);
    s = { ...s, done: addTally(s.done, j.tally), history: [...s.history, { typed: flushed.committed, states: j.states }], input: EMPTY };
  }
  return { ...s, finishedAt: end };
}

/** 줄 넘김: 원문 길이 이상 쳤을 때만. */
function advance(s: Session, now: number): Session {
  const flushed = flush(s.input);
  if (flushed.committed.length < currentTarget(s).units.length) return s;
  const j = judgeCurrent(s, flushed);
  const next: Session = {
    ...s,
    done: addTally(s.done, j.tally),
    history: [...s.history, { typed: flushed.committed, states: j.states }],
    input: EMPTY,
    lineIdx: s.lineIdx + 1,
  };
  return next.lineIdx >= s.lines.length ? finish(next, now) : next;
}

/** autoAdvance: 마지막 글자까지 확정(조합 중 없음)되면 넘긴다. */
function maybeAuto(s: Session, now: number): Session {
  if (!s.opts.autoAdvance || s.input.pending !== "") return s;
  return s.input.committed.length >= currentTarget(s).units.length ? advance(s, now) : s;
}

export function dispatch(s: Session, ev: SessionEvent, now: number): Session {
  if (s.finishedAt !== null) return s;
  if (timedOut(s, now)) return finish(s, now);
  if (s.pausedAt !== null && ev.type !== "resume" && ev.type !== "abort" && ev.type !== "tick") return s;
  switch (ev.type) {
    case "tick":
      return s;
    case "pause":
      return s.pausedAt === null && s.startedAt !== null ? { ...s, pausedAt: now } : s;
    case "resume":
      return s.pausedAt === null ? s : { ...s, pausedMs: s.pausedMs + Math.max(0, now - s.pausedAt), pausedAt: null };
    case "abort":
      return finish(s, now);
    case "commit": {
      if (s.opts.inputMode !== "ime" || ev.text === "") return s;
      const chars = normalizeImeText(ev.text); // 확정 글자열 통째로 NFKC: 반각 ｶﾞ도 ガ 하나
      if (chars.length === 0) return s;
      return maybeAuto({ ...s, input: { committed: [...s.input.committed, ...chars], pending: "" }, startedAt: s.startedAt ?? now }, now);
    }
    case "key": {
      if (s.opts.inputMode === "ime") return s;
      const started = s.startedAt ?? now;
      const units = currentTarget(s).units;
      if (!s.opts.enterOnly && ev.key === " " && flush(s.input).committed.length >= units.length) return advance(s, now);
      const at = s.input.committed.length;
      const want = units[at];
      // 목표 자리가 가나가 아닌 반각 문자이고 조합 중인 로마자가 없으면 그대로 넣는다.
      const literal = s.input.pending === "" && want !== undefined && !isHiragana(want) && want !== "ー" &&
        isAsciiPrintable(want);
      const input = literal ? feedLiteral(s.input, ev.key) : feed(s.input, ev.key, s.opts.punct);
      return maybeAuto({ ...s, input, startedAt: started }, now);
    }
    case "backspace":
      return { ...s, input: backspace(s.input) };
    case "enter":
      return advance(s, now);
  }
}

export type Snapshot = {
  page: number;
  totalPages: number;
  /** 현재 쪽 안에서의 줄 번호(0부터). */
  lineInPage: number;
  states: UnitState[];
  elapsedMs: number;
  remainingMs: number | null;
  accuracy: number;
  kpm: number;
  finished: boolean;
  paused: boolean;
};

export function snapshot(s: Session, now: number): Snapshot {
  const per = s.opts.linesPerPage;
  const totalPages = Math.max(1, Math.ceil(s.lines.length / per));
  const idx = Math.min(s.lineIdx, Math.max(s.lines.length - 1, 0));
  const live = s.finishedAt === null && s.lineIdx < s.lines.length ? judgeCurrent(s) : null;
  const tally = live ? addTally(s.done, live.tally) : s.done;
  const elapsedMs = elapsedAt(s, s.finishedAt ?? now);
  return {
    page: Math.floor(idx / per) + 1,
    totalPages,
    lineInPage: idx % per,
    states: live?.states ?? [],
    elapsedMs,
    remainingMs: s.opts.mode === "test" ? Math.max(0, s.opts.testMs - elapsedMs) : null,
    accuracy: accuracy(tally.correctUnits, tally.typedUnits),
    kpm: perMinute(tally.correctStrokes, elapsedMs),
    finished: s.finishedAt !== null,
    paused: s.pausedAt !== null,
  };
}
