/**
 * 화면 줄 나누기와 쪽 나누기 (원본 01 §4.4, §5.1 / docs/02 §2.2 / docs/03 M3).
 *
 * - 폭은 주입한 measure로 잰다(브라우저에서는 canvas measureText, 테스트에서는 가짜 함수).
 * - 글자 단위로 나누되 루비 Segment는 쪼개지 않는다. 루비 Segment의 폭은 max(본문, 루비 × rubyScale).
 * - 나뉜 줄 머리의 공백은 지운다(원본과 같음).
 * - 금칙: 줄 머리 금지 문자는 앞줄 끝에 붙이고(폭 초과 허용), 줄 끝 금지 문자는 다음 줄로 넘긴다.
 */
import { isLineEndForbidden, isLineStartForbidden } from "../core/kinsoku.ts";
import { type Line, type Segment, type Target, buildTarget } from "../core/text.ts";

export type Measure = (text: string) => number;
export type WrapOptions = { maxWidth: number; measure: Measure; rubyScale?: number };
export type DisplayLine = { segments: Segment[]; source: number };

const isSpace = (s: Segment) => !s.ruby && (s.surface === " " || s.surface === "　");
const firstChar = (s: Segment) => [...s.surface][0] ?? "";
const lastChar = (s: Segment) => [...s.surface].at(-1) ?? "";

function segmentWidth(s: Segment, measure: Measure, rubyScale: number): number {
  const base = measure(s.surface);
  return s.ruby ? Math.max(base, measure(s.reading) * rubyScale) : base;
}

export function wrapLine(segments: Segment[], opts: WrapOptions): { segments: Segment[] }[] {
  const rubyScale = opts.rubyScale ?? 0.5;
  const out: { segments: Segment[] }[] = [];
  let cur: Segment[] = [];
  let width = 0;
  const widthOf = (xs: Segment[]) => xs.reduce((a, s) => a + segmentWidth(s, opts.measure, rubyScale), 0);

  for (const seg of segments) {
    const w = segmentWidth(seg, opts.measure, rubyScale);
    if (cur.length === 0) {
      if (out.length > 0 && isSpace(seg)) continue; // 나뉜 줄 머리의 공백
      cur = [seg];
      width = w;
      continue;
    }
    if (width + w <= opts.maxWidth || (!seg.ruby && isLineStartForbidden(firstChar(seg)))) {
      cur.push(seg);
      width += w;
      continue;
    }
    // 줄을 나눈다. 줄 끝의 여는 괄호는 다음 줄로 넘긴다.
    const carry: Segment[] = [];
    while (cur.length > 1 && !cur.at(-1)!.ruby && isLineEndForbidden(lastChar(cur.at(-1)!))) carry.unshift(cur.pop()!);
    out.push({ segments: cur });
    if (isSpace(seg) && carry.length === 0) {
      cur = [];
      width = 0;
      continue;
    }
    cur = [...carry, seg];
    width = widthOf(cur);
  }
  if (cur.length > 0) out.push({ segments: cur });
  return out;
}

export type Layout = { lines: DisplayLine[]; targets: Target[]; totalPages: number };

export function layoutLines(lines: Line[], opts: WrapOptions & { linesPerPage: number }): Layout {
  const display: DisplayLine[] = [];
  lines.forEach((l, source) => {
    for (const w of wrapLine(l.segments, opts)) display.push({ segments: w.segments, source });
  });
  return {
    lines: display,
    targets: display.map((d) => buildTarget(d.segments)),
    totalPages: Math.max(1, Math.ceil(display.length / opts.linesPerPage)),
  };
}

/** 브라우저용: 주어진 CSS font로 글자 폭을 재는 함수. 결과를 글자열별로 캐시한다. */
export function canvasMeasure(font: string): Measure {
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) throw new Error("canvas 2d를 쓸 수 없습니다");
  ctx.font = font;
  const cache = new Map<string, number>();
  return (text) => {
    let w = cache.get(text);
    if (w === undefined) {
      w = ctx.measureText(text).width;
      cache.set(text, w);
    }
    return w;
  };
}
