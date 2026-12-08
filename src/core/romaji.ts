/**
 * 로마자 → 가나 변환기 (docs/03 §5.1).
 *
 * 친 로마자를 표준 IME 규칙으로 가나 열(committed)과 아직 결정되지 않은 버퍼(pending)로 바꾼다.
 * 판정은 이 가나 열을 목표 가나와 위치별로 비교한다(원본의 "글자를 자모 키 열로 나눠 비교"와 같은 구조).
 */

export type RomajiState = { readonly committed: readonly string[]; readonly pending: string };

export const EMPTY: RomajiState = { committed: [], pending: "" };

export const DEFAULT_PUNCT: Readonly<Record<string, string>> = {
  "-": "ー",
  ",": "、",
  ".": "。",
  "[": "「",
  "]": "」",
  "/": "・",
};

const VOWELS = ["a", "i", "u", "e", "o"] as const;

function row(prefix: string, kana: readonly (string | null)[], into: Map<string, string>): void {
  VOWELS.forEach((v, i) => {
    const k = kana[i];
    if (k) into.set(prefix + v, k);
  });
}

function buildTable(): Map<string, string> {
  const t = new Map<string, string>();
  row("", ["あ", "い", "う", "え", "お"], t);
  row("k", ["か", "き", "く", "け", "こ"], t);
  row("s", ["さ", "し", "す", "せ", "そ"], t);
  row("t", ["た", "ち", "つ", "て", "と"], t);
  row("n", ["な", "に", "ぬ", "ね", "の"], t);
  row("h", ["は", "ひ", "ふ", "へ", "ほ"], t);
  row("m", ["ま", "み", "む", "め", "も"], t);
  row("y", ["や", "い", "ゆ", "いぇ", "よ"], t);
  row("r", ["ら", "り", "る", "れ", "ろ"], t);
  row("w", ["わ", "うぃ", "う", "うぇ", "を"], t);
  row("g", ["が", "ぎ", "ぐ", "げ", "ご"], t);
  row("z", ["ざ", "じ", "ず", "ぜ", "ぞ"], t);
  row("d", ["だ", "ぢ", "づ", "で", "ど"], t);
  row("b", ["ば", "び", "ぶ", "べ", "ぼ"], t);
  row("p", ["ぱ", "ぴ", "ぷ", "ぺ", "ぽ"], t);
  row("v", ["ゔぁ", "ゔぃ", "ゔ", "ゔぇ", "ゔぉ"], t);
  row("f", ["ふぁ", "ふぃ", "ふ", "ふぇ", "ふぉ"], t);
  row("c", ["か", "し", "く", "せ", "こ"], t);
  row("q", ["くぁ", "くぃ", "く", "くぇ", "くぉ"], t);
  row("j", ["じゃ", "じ", "じゅ", "じぇ", "じょ"], t);
  row("x", ["ぁ", "ぃ", "ぅ", "ぇ", "ぉ"], t);
  row("l", ["ぁ", "ぃ", "ぅ", "ぇ", "ぉ"], t);
  // 요음: 자음 + y
  const yoon: [string, string][] = [
    ["ky", "き"], ["sy", "し"], ["ty", "ち"], ["cy", "ち"], ["ny", "に"], ["hy", "ひ"], ["my", "み"],
    ["ry", "り"], ["gy", "ぎ"], ["zy", "じ"], ["jy", "じ"], ["dy", "ぢ"], ["by", "び"], ["py", "ぴ"],
    ["fy", "ふ"], ["vy", "ゔ"],
  ];
  for (const [p, base] of yoon) row(p, [base + "ゃ", base + "ぃ", base + "ゅ", base + "ぇ", base + "ょ"], t);
  row("sh", ["しゃ", "し", "しゅ", "しぇ", "しょ"], t);
  row("ch", ["ちゃ", "ち", "ちゅ", "ちぇ", "ちょ"], t);
  row("ts", ["つぁ", "つぃ", "つ", "つぇ", "つぉ"], t);
  row("th", ["てゃ", "てぃ", "てゅ", "てぇ", "てょ"], t);
  row("dh", ["でゃ", "でぃ", "でゅ", "でぇ", "でょ"], t);
  row("wh", ["うぁ", "うぃ", "う", "うぇ", "うぉ"], t);
  for (const p of ["xy", "ly"]) row(p, ["ゃ", "ぃ", "ゅ", "ぇ", "ょ"], t);
  t.set("twu", "とぅ");
  t.set("dwu", "どぅ");
  for (const k of ["xtu", "ltu", "xtsu", "ltsu"]) t.set(k, "っ");
  for (const k of ["xwa", "lwa"]) t.set(k, "ゎ");
  for (const k of ["nn", "n'", "xn"]) t.set(k, "ん");
  return t;
}

/** 로마자 표기 → 가나. 같은 가나에 여러 표기가 있다. */
export const TABLE: ReadonlyMap<string, string> = buildTable();

function withPunct(punct: Readonly<Record<string, string>>): Map<string, string> {
  const t = new Map(TABLE);
  for (const [k, v] of Object.entries(punct)) t.set(k, v);
  return t;
}

const TABLE_CACHE = new WeakMap<object, Map<string, string>>();
function tableFor(punct: Readonly<Record<string, string>>): Map<string, string> {
  let t = TABLE_CACHE.get(punct);
  if (!t) {
    t = withPunct(punct);
    TABLE_CACHE.set(punct, t);
  }
  return t;
}

function hasPrefix(table: Map<string, string>, p: string): boolean {
  for (const k of table.keys()) if (k.length > p.length && k.startsWith(p)) return true;
  return false;
}

const isConsonant = (c: string) => /^[bcdfghjklmpqrstvwxyz]$/.test(c);

/** 키 하나를 넣는다. 새 상태를 돌려주고 인자는 바꾸지 않는다. */
export function feed(state: RomajiState, key: string, punct = DEFAULT_PUNCT): RomajiState {
  const table = tableFor(punct);
  const committed = [...state.committed];
  let buf = state.pending + key.toLowerCase();
  for (;;) {
    if (buf === "") break;
    const exact = table.get(buf);
    if (exact !== undefined && !(buf === "n")) {
      committed.push(...exact);
      buf = "";
      break;
    }
    if (hasPrefix(table, buf)) break;
    // n + (모음·y·n·' 이 아닌 글자) → ん
    if (buf.length >= 2 && buf[0] === "n") {
      committed.push("ん");
      buf = buf.slice(1);
      continue;
    }
    // 같은 자음 두 번 → っ
    if (buf.length >= 2 && buf[0] === buf[1] && isConsonant(buf[0]!)) {
      committed.push("っ");
      buf = buf.slice(1);
      continue;
    }
    // 어떤 표기의 앞부분도 아니면 첫 글자를 그대로 내보낸다.
    committed.push(buf[0]!);
    buf = buf.slice(1);
  }
  return { committed, pending: buf };
}

/** 로마자 변환을 거치지 않고 글자를 그대로 넣는다(목표 자리가 반각 문자일 때). */
export function feedLiteral(state: RomajiState, ch: string): RomajiState {
  return { committed: [...flush(state).committed, ch], pending: "" };
}

/** 남은 버퍼를 확정한다. n은 ん, 그 밖에는 글자 그대로. */
export function flush(state: RomajiState): RomajiState {
  if (state.pending === "") return state;
  const rest = state.pending === "n" ? ["ん"] : [...state.pending];
  return { committed: [...state.committed, ...rest], pending: "" };
}

export function backspace(state: RomajiState): RomajiState {
  if (state.pending !== "") return { committed: state.committed, pending: state.pending.slice(0, -1) };
  return { committed: state.committed.slice(0, -1), pending: "" };
}

export function convert(keys: string, punct = DEFAULT_PUNCT): RomajiState {
  let s = EMPTY;
  for (const k of keys) s = feed(s, k, punct);
  return s;
}

/**
 * 조합 중인 pending이 목표 units[i..]를 만들 수 있는 앞부분인가.
 * 원본에서 조합 중인 마지막 글자의 앞부분 일치에 부분 점수를 주던 판정(01 §5.3)에 해당한다.
 */
export function pendingCompatible(
  pending: string,
  units: readonly string[],
  i: number,
  punct = DEFAULT_PUNCT,
): boolean {
  if (pending === "") return true;
  const rest = units.slice(i).join("");
  if (rest === "") return false;
  const table = tableFor(punct);
  if (pending === "n" && rest.startsWith("ん")) return true;
  for (const [k, v] of table) if (k.startsWith(pending) && rest.startsWith(v)) return true;
  if (rest.startsWith("っ") && pending.length === 1 && isConsonant(pending) && pending !== "n") {
    const after = rest.slice(1);
    for (const [k, v] of table) if (k.startsWith(pending) && after !== "" && after.startsWith(v)) return true;
  }
  return false;
}

/** 가나 문자열을 만드는 가장 짧은 로마자 표기의 길이. 없으면 undefined. */
export function minSpelling(kana: string, punct = DEFAULT_PUNCT): number | undefined {
  let best: number | undefined;
  for (const [k, v] of tableFor(punct)) if (v === kana && (best === undefined || k.length < best)) best = k.length;
  return best;
}

/** 가나를 만드는 가장 짧은 표기의 첫 글자. ん 비용 판정에 쓴다. */
export function firstKeyOf(kana: string, punct = DEFAULT_PUNCT): string | undefined {
  let best: string | undefined;
  for (const [k, v] of tableFor(punct)) if (v === kana && (best === undefined || k.length < best.length)) best = k;
  return best?.[0];
}
