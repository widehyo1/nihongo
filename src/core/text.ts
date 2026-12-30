/**
 * 본문 파싱과 정규화 (docs/02 §2.2, docs/03 §5).
 */
import { DEFAULT_PUNCT } from "./romaji.ts";
import { unitStrokes } from "./metrics.ts";
import { isAsciiPrintable, isHiragana, toHiragana } from "./kana.ts";

/** 표시 단위. 루비가 있는 한자 덩어리 하나, 또는 한 글자. */
/**
 * ruby: 후리가나를 표시한다. auto: 읽기를 자동으로 채웠다(읽기 파일 또는 형태소 분석).
 * user: 사용자가 고친 읽기. span: 자동으로 채운 기본 줄에서의 Segment 범위 [start, end) (읽기 편집용).
 */
export type Segment = {
  surface: string;
  reading: string;
  ruby: boolean;
  auto?: boolean;
  user?: boolean;
  span?: [number, number];
};
export type Line = { segments: Segment[] };
export type Document = { title: string; lines: Line[] };

/** 판정 목표. units는 칠 단위(모드 B: 가나 한 글자씩), segOf는 각 단위가 속한 Segment 번호. */
export type Target = {
  units: string[];
  segOf: number[];
  segments: Segment[];
  /** 단위별 키 수. 없으면 units에서 계산한다(모드 B). 모드 A는 읽기에서 나눠 준다. */
  strokes?: number[];
};

const KANJI_RE = /[\p{Script=Han}々〆ヶ]/u;
export const isKanji = (ch: string) => KANJI_RE.test(ch);

/** 반각 탁점·반탁점 */
const HALF_VOICED = new Set(["\uFF9E", "\uFF9F"]);

/** 한 글자의 기본 읽기. 가나는 히라가나로, 한자는 빈 문자열(서버가 채운다), 그 밖에는 글자 그대로. */
function defaultReading(ch: string): string {
  if (isKanji(ch)) return "";
  return toHiragana(ch);
}

/**
 * 루비 괄호: 여는 글자 → 닫는 글자.
 * ＜＞는 일본어 IME에서 < > 키로 바로 나오므로 직접 적기 좋은 기본 표기다(漢字＜かんじ＞).
 * 반각 <>와 아오조라문고 형식 《》도 받는다.
 */
const RUBY_BRACKETS: Readonly<Record<string, string>> = { "＜": "＞", "<": ">", "《": "》" };

/** 루비(｜기준＜읽기＞, 한자＜읽기＞, 아오조라문고 《》)와 주석(［＃…］)을 처리한다. 붙일 글자가 없으면 괄호를 그대로 둔다. */
export function parseLine(raw: string): Segment[] {
  const text = raw.replace(/［＃[^］]*］/g, "");
  const segs: Segment[] = [];
  const chars = [...text];
  let explicitStart: number | null = null; // ｜ 이후 segs 위치
  let i = 0;
  while (i < chars.length) {
    const ch = chars[i]!;
    if (ch === "｜" || ch === "|") {
      explicitStart = segs.length;
      i++;
      continue;
    }
    const closer = RUBY_BRACKETS[ch];
    if (closer !== undefined) {
      const close = chars.indexOf(closer, i + 1);
      if (close < 0) {
        segs.push({ surface: ch, reading: ch, ruby: false });
        i++;
        continue;
      }
      const reading = toHiragana(chars.slice(i + 1, close).join(""));
      let start: number;
      if (explicitStart !== null) {
        start = explicitStart;
      } else {
        start = segs.length;
        while (start > 0 && !segs[start - 1]!.ruby && isKanji(segs[start - 1]!.surface)) start--;
      }
      if (start >= segs.length || reading === "") {
        // 붙일 한자가 없거나 읽기가 비었다: 루비가 아니라 글자 그대로
        segs.push({ surface: ch, reading: ch, ruby: false });
        i++;
        continue;
      }
      const base = segs.splice(start).map((s) => s.surface).join("");
      segs.push({ surface: base, reading, ruby: true });
      explicitStart = null;
      i = close + 1;
      continue;
    }
    // 반각 탁점·반탁점(ﾞ ﾟ)은 따로 저장된 글자라 앞 글자와 한 Segment로 묶는다(ｶﾞ → 판정 단위 ガ 하나)
    const prev = segs.at(-1);
    if (HALF_VOICED.has(ch) && prev && !prev.ruby && !isKanji(prev.surface)) {
      prev.surface += ch;
      prev.reading = defaultReading(prev.surface);
      i++;
      continue;
    }
    segs.push({ surface: ch, reading: defaultReading(ch), ruby: false });
    i++;
  }
  return segs;
}

const TRIM_RE = /^[\s　]+|[\s　]+$/g;

export function parseDocument(raw: string, fallbackTitle: string): Document {
  const rows = raw.replace(/^﻿/, "").replace(/\r\n?/g, "\n").split("\n");
  let title = fallbackTitle;
  const first = rows.findIndex((r) => r.replace(TRIM_RE, "") !== "");
  if (first >= 0) {
    const m = /^#\s+(.+)$/.exec(rows[first]!.replace(TRIM_RE, ""));
    if (m) {
      title = m[1]!.trim();
      rows.splice(first, 1);
    }
  }
  const lines: Line[] = [];
  for (const r of rows) {
    const t = r.replace(TRIM_RE, "");
    if (t === "") continue;
    lines.push({ segments: parseLine(t) });
  }
  return { title, lines };
}

const PUNCT_KANA = new Set(Object.values(DEFAULT_PUNCT));

/** 칠 수 있는 단위인가: 히라가나, 장음, punctMap의 기호, 반각 ASCII. */
export function isTypeable(u: string): boolean {
  return isHiragana(u) || u === "ー" || PUNCT_KANA.has(u) || isAsciiPrintable(u);
}

/**
 * 한 단위로 정규화: 먼저 NFKC(반각 가타카나→전각, ｶﾞ→ガ, 전각 영숫자·기호→반각), 그다음 가타카나→히라가나.
 * 가나 기호(、。「」ー・)는 NFKC에서 바뀌지 않는다.
 */
function normalizeUnits(s: string): string[] {
  return [...toHiragana(s.normalize("NFKC"))];
}

/** Segment 열에서 판정 목표를 만든다. 칠 수 없는 글자는 단위에서 빠지고 표시만 된다. */
export function buildTarget(segments: Segment[]): Target {
  const units: string[] = [];
  const segOf: number[] = [];
  segments.forEach((seg, si) => {
    const src = seg.ruby || isKanji(seg.surface[0] ?? "") ? seg.reading : seg.surface;
    for (const u of normalizeUnits(src)) {
      if (!isTypeable(u)) continue;
      units.push(u);
      segOf.push(si);
    }
  });
  return { units, segOf, segments };
}

/** 반각·전각 공백: 모드 A에서는 칠 단위에서 뺀다. */
const isBlank = (ch: string) => ch === " " || ch === "\u3000";

/** 모드 A: IME로 확정한 글자열을 단위로. 통째로 NFKC해야 반각 탁점이 앞 글자와 합쳐진다. 공백은 목표와 같이 무시한다. */
export function normalizeImeText(text: string): string[] {
  return [...text.normalize("NFKC")].filter((c) => !isBlank(c));
}

/**
 * 모드 A 목표: 표시 글자를 그대로 단위로 쓴다(공백 제외).
 * 키 수는 Segment 읽기의 최소 로마자 타수 합을 그 Segment의 글자 수로 나눠 준다(나머지는 앞 글자부터).
 */
export function buildTargetIme(segments: Segment[], punct = DEFAULT_PUNCT): Target {
  const units: string[] = [];
  const segOf: number[] = [];
  const strokes: number[] = [];
  segments.forEach((seg, si) => {
    // Segment 단위로 NFKC: 반각 ｶﾞ(두 글자)가 ガ 하나가 된다
    const chars = [...seg.surface.normalize("NFKC")].filter((c) => !isBlank(c));
    if (chars.length === 0) return;
    const reading = buildTarget([seg]).units;
    const total = reading.length > 0 ? unitStrokes(reading, punct).reduce((a, b) => a + b, 0) : chars.length;
    const base = Math.floor(total / chars.length);
    let rest = total - base * chars.length;
    for (const c of chars) {
      units.push(c);
      segOf.push(si);
      strokes.push(base + (rest > 0 ? 1 : 0));
      if (rest > 0) rest--;
    }
  });
  return { units, segOf, segments, strokes };
}
