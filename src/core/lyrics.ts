/**
 * 가사 정리 변환 (docs/06 §4.2, §10 T6, docs/04 §4). 화면과 서버가 함께 쓰는 순수 함수.
 * - 괄호 읽기 漢字（かんじ）·漢字(かんじ) → 漢字＜かんじ＞. 괄호 앞이 한자이고 안이 가나일 때만 바꾼다.
 * - 변환 지점 목록을 돌려주어 미리보기에서 줄마다 켜고 끌 수 있게 한다.
 * - 빈 줄 정리, 반복 표기(×2) 펼치기, 첫 줄 '# 곡명 / P명' 붙이기.
 * 줄 번호는 줄바꿈만 맞춘 원문(normalizeNewlines)의 줄 번호(0부터)다.
 */
import { isKanji } from "./text.ts";

/** 괄호 읽기 하나. col·length는 그 줄 안의 UTF-16 위치(여는 괄호부터 닫는 괄호까지). */
export type ParenReading = {
  line: number;
  col: number;
  length: number;
  /** 괄호 바로 앞의 한자 덩어리 (루비가 붙을 글자) */
  base: string;
  /** 괄호 안의 읽기 (원문 그대로) */
  reading: string;
};

export type LyricsOptions = {
  /** 괄호 읽기를 바꾸지 않을 줄 번호 (미리보기에서 끈 줄) */
  rubyOffLines?: Iterable<number>;
  /** 괄호 읽기를 아예 바꾸지 않는다 */
  noRuby?: boolean;
  /** 빈 줄 정리 (기본 켬) */
  tidyBlank?: boolean;
  /** 반복 표기(×2) 펼치기 (기본 끔) */
  expandRepeats?: boolean;
  /** 있으면 첫 줄에 '# 곡명 / P명'을 붙인다 */
  title?: string;
  producer?: string;
};

export type PreparedLyrics = {
  /** 저장할 본문 (끝에 줄바꿈 하나) */
  text: string;
  /** 원문에서 찾은 괄호 읽기 전부 (끈 줄 것도 포함) */
  points: ParenReading[];
};

/** 줄바꿈을 \n으로 맞추고 BOM을 뗀다. */
export function normalizeNewlines(raw: string): string {
  return raw.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
}

const PAREN_CLOSE: Readonly<Record<string, string>> = { "（": "）", "(": ")" };
const isCloser = (ch: string) => ch === "）" || ch === ")";
/** 읽기로 받는 글자: 히라가나·가타카나·장음·반복 기호 */
const KANA_RE = /^[ぁ-ゖゝゞァ-ヺー-ヾ]+$/u;

/** 한 줄에서 괄호 읽기를 찾는다. 여는 괄호는 （ (, 닫는 괄호는 ） ) 어느 쪽이든 받는다. */
function findInLine(text: string, line: number): ParenReading[] {
  const out: ParenReading[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (PAREN_CLOSE[ch] === undefined) {
      i++;
      continue;
    }
    // 앞의 한자 덩어리 (서로게이트 쌍도 한 글자로 본다)
    let start = i;
    for (;;) {
      const prev = [...text.slice(Math.max(0, start - 2), start)].pop();
      if (prev === undefined || !isKanji(prev)) break;
      start -= prev.length;
    }
    let close = i + 1;
    while (close < text.length && !isCloser(text[close]!) && PAREN_CLOSE[text[close]!] === undefined) close++;
    if (start === i || close >= text.length || !isCloser(text[close]!)) {
      i++;
      continue;
    }
    const reading = text.slice(i + 1, close);
    if (!KANA_RE.test(reading)) {
      i++;
      continue;
    }
    out.push({ line, col: i, length: close - i + 1, base: text.slice(start, i), reading });
    i = close + 1;
  }
  return out;
}

/** 원문 전체의 괄호 읽기 목록. */
export function findParenReadings(raw: string): ParenReading[] {
  return normalizeNewlines(raw)
    .split("\n")
    .flatMap((l, n) => findInLine(l, n));
}

/** 괄호 읽기를 ＜＞로 바꾼다. offLines의 줄은 그대로 둔다. 줄 수는 바뀌지 않는다. */
export function convertParenReadings(raw: string, offLines: Iterable<number> = []): string {
  const off = new Set(offLines);
  return normalizeNewlines(raw)
    .split("\n")
    .map((l, n) => {
      if (off.has(n)) return l;
      let out = "";
      let pos = 0;
      for (const p of findInLine(l, n)) {
        out += `${l.slice(pos, p.col)}＜${p.reading}＞`;
        pos = p.col + p.length;
      }
      return out + l.slice(pos);
    })
    .join("\n");
}

/** 줄 끝 공백을 지우고, 이어진 빈 줄은 하나로, 앞뒤 빈 줄은 없앤다. */
export function tidyBlankLines(raw: string): string {
  const out: string[] = [];
  for (const l of normalizeNewlines(raw).split("\n")) {
    const t = l.replace(/[\s　]+$/u, "");
    if (t.replace(/^[\s　]+/u, "") === "") {
      if (out.length > 0 && out[out.length - 1] !== "") out.push("");
    } else {
      out.push(t);
    }
  }
  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  return out.join("\n");
}

/** 줄 끝 반복 표기: ×2, x2, ✕2, (×2), （×2）, ［×2］ */
const REPEAT_RE = /[\s　]*[（(［\[]?[×xX✕✖＊*][\s　]*([2-9２-９])[）)］\]]?[\s　]*$/u;
const toAsciiDigit = (d: string) => String.fromCharCode(d.charCodeAt(0) >= 0xff10 ? d.charCodeAt(0) - 0xfee0 : d.charCodeAt(0));

/** 줄 끝의 '×N'을 지우고 그 줄을 N번 쓴다. 표기만 있는 줄은 그대로 둔다. */
export function expandRepeatMarks(raw: string): string {
  return normalizeNewlines(raw)
    .split("\n")
    .flatMap((l) => {
      const m = REPEAT_RE.exec(l);
      if (!m) return [l];
      const body = l.slice(0, m.index);
      if (body.replace(/[\s　]/gu, "") === "") return [l];
      return Array.from({ length: Number(toAsciiDigit(m[1]!)) }, () => body);
    })
    .join("\n");
}

/** 첫 줄 제목 '# 곡명 / P명'. P명이 없으면 '# 곡명'. */
export function titleLine(title: string, producer?: string): string {
  const t = title.trim();
  const p = producer?.trim();
  return p ? `# ${t} / ${p}` : `# ${t}`;
}

/** 본문 앞에 제목 줄을 붙인다. 이미 '# '로 시작하는 첫 줄이 있으면 바꾼다. */
export function withTitle(raw: string, title: string, producer?: string): string {
  const rows = normalizeNewlines(raw).split("\n");
  const first = rows.findIndex((r) => r.trim() !== "");
  if (first >= 0 && /^#\s/.test(rows[first]!.trim())) rows.splice(0, first + 1);
  while (rows.length > 0 && rows[0]!.trim() === "") rows.shift();
  return [titleLine(title, producer), ...rows].join("\n");
}

/**
 * 가져오기 미리보기·저장용 한 번에 정리.
 * 순서: 괄호 읽기 변환(원문 줄 번호 기준) → 반복 표기 펼치기 → 빈 줄 정리 → 제목 줄.
 */
export function prepareLyrics(raw: string, opts: LyricsOptions = {}): PreparedLyrics {
  const src = normalizeNewlines(raw);
  const points = findParenReadings(src);
  let text = opts.noRuby ? src : convertParenReadings(src, opts.rubyOffLines);
  if (opts.expandRepeats) text = expandRepeatMarks(text);
  if (opts.tidyBlank !== false) text = tidyBlankLines(text);
  if (opts.title?.trim()) text = withTitle(text, opts.title, opts.producer);
  return { text: `${text}\n`, points };
}
