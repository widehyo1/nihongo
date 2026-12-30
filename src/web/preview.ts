/**
 * 원문 수정·가져오기 미리보기용 "앱에서 보일 모양" 렌더러 및 줄번호 편집기 도우미.
 * 서버(/api/preview-readings)에서 사용자 읽기 사전 + kuromoji로 자동 요미가나를 채워 표시한다.
 */
import { normalizeNewlines } from "../core/lyrics.ts";
import { type Segment, isKanji, parseLine } from "../core/text.ts";
import { type PreviewLine, api } from "./api.ts";
import { esc } from "./dom.ts";

function segPreviewHtml(s: Segment): string {
  const inner = s.ruby ? `<ruby>${esc(s.surface)}<rt>${esc(s.reading)}</rt></ruby>` : esc(s.surface);
  if (s.ruby && s.auto) return `<span class="seg auto">${inner}</span>`;
  if (s.ruby) return `<span class="seg file">${inner}</span>`;
  if (s.reading === "" && isKanji(s.surface)) return `<span class="seg unread">${inner}</span>`;
  return inner;
}

export type RenderPreviewOptions = {
  /** 원문에는 없고 자동 추가된 첫 제목 줄(# ...)에 줄번호를 매기지 않고 다음 줄부터 1번으로 시작한다 */
  skipLeadingTitleNumber?: boolean;
};

export function renderPreviewLines(lines: PreviewLine[], opts: RenderPreviewOptions = {}): string {
  let num = 0;
  return lines
    .map((l, idx) => {
      const outLine = idx + 1;
      const skip = opts.skipLeadingTitleNumber && idx === 0 && l.kind === "title";
      const displayNum = skip ? 0 : ++num;
      const ln = skip
        ? `<span class="ol-ln empty" aria-hidden="true"></span>`
        : `<button type="button" class="ol-ln" data-ol-line="${outLine}" data-display-line="${displayNum}" title="${displayNum}번 줄로 이동">${displayNum}</button>`;
      if (l.kind === "title") return `<div class="ol title" data-ol="${outLine}">${ln}<span class="ol-tx">${esc(l.title)}</span></div>`;
      if (l.kind === "blank") return `<div class="ol" data-ol="${outLine}">${ln}<span class="ol-tx">&nbsp;</span></div>`;
      return `<div class="ol" data-ol="${outLine}">${ln}<span class="ol-tx">${l.segments.map(segPreviewHtml).join("")}</span></div>`;
    })
    .join("");
}

/** 서버 응답 전 또는 실패 시 쓰는 로컬 미리보기(본문 루비만). */
export function localPreviewLines(text: string): PreviewLine[] {
  return normalizeNewlines(text)
    .replace(/\n$/, "")
    .split("\n")
    .map((l) => {
      const t = l.trim();
      if (t === "") return { kind: "blank" as const };
      const m = /^#\s+(.+)$/.exec(t);
      if (m) return { kind: "title" as const, title: m[1]! };
      return { kind: "line" as const, segments: parseLine(l) };
    });
}

/** 미리보기 영역에 자동 요미가나를 채워 그린다. 겹친 요청은 마지막 것만 반영한다. */
export function createPreviewRenderer(getContainer: () => HTMLElement | null) {
  let seq = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function cancel() {
    ++seq;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function update(
    text: string,
    opts: { immediate?: boolean; delayMs?: number; renderLocalFirst?: boolean; skipLeadingTitleNumber?: boolean } = {},
  ) {
    const my = ++seq;
    const renderOpts: RenderPreviewOptions = { skipLeadingTitleNumber: opts.skipLeadingTitleNumber };
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (opts.renderLocalFirst) {
      const el = getContainer();
      if (el) el.innerHTML = renderPreviewLines(localPreviewLines(text), renderOpts);
    }
    const run = async () => {
      timer = null;
      try {
        const { lines } = await api.previewReadings(text);
        if (my !== seq) return;
        const el = getContainer();
        if (el) el.innerHTML = renderPreviewLines(lines, renderOpts);
      } catch {
        if (my !== seq) return;
        const el = getContainer();
        if (el && !opts.renderLocalFirst) el.innerHTML = renderPreviewLines(localPreviewLines(text), renderOpts);
      }
    };
    if (opts.immediate) void run();
    else timer = setTimeout(() => void run(), opts.delayMs ?? 180);
  }

  return { update, cancel };
}

export type NumberedTextarea = {
  sync: () => void;
  scrollToLine: (line1Based: number) => void;
};

/**
 * .ta-wrap 안의 .ta-gutter 와 textarea 를 줄번호·스크롤 동기화로 묶는다.
 * textarea는 white-space: pre 로 1줄=1행을 유지해 줄번호와 세로 위치가 어긋나지 않는다.
 */
export function setupNumberedTextarea(wrap: HTMLElement): NumberedTextarea {
  const gutter = wrap.querySelector<HTMLElement>(".ta-gutter")!;
  const ta = wrap.querySelector<HTMLTextAreaElement>("textarea")!;
  let renderedCount = 0;
  let activeLine = 0;

  function sync() {
    const count = Math.max(1, ta.value.split("\n").length);
    if (count !== renderedCount) {
      renderedCount = count;
      let html = "";
      for (let i = 1; i <= count; i++) {
        html += `<div class="gl${i === activeLine ? " active" : ""}" data-gl="${i}">${i}</div>`;
      }
      gutter.innerHTML = html;
    }
    gutter.scrollTop = ta.scrollTop;
  }

  function scrollToLine(line1Based: number) {
    sync();
    const lines = ta.value.split("\n");
    const idx = Math.max(0, Math.min(lines.length - 1, line1Based - 1));
    let start = 0;
    for (let i = 0; i < idx; i++) start += lines[i]!.length + 1;
    const end = start + lines[idx]!.length;

    activeLine = idx + 1;
    gutter.querySelectorAll(".gl.active").forEach((el) => el.classList.remove("active"));
    gutter.querySelector(`.gl[data-gl="${activeLine}"]`)?.classList.add("active");

    const cs = getComputedStyle(ta);
    const lh = Number.parseFloat(cs.lineHeight) || Number.parseFloat(cs.fontSize) * 1.7 || 24;
    const padTop = Number.parseFloat(cs.paddingTop) || 0;
    const targetTop = Math.max(0, padTop + idx * lh - ta.clientHeight / 2 + lh / 2);

    ta.focus({ preventScroll: true });
    ta.setSelectionRange(start, end);
    ta.scrollTop = targetTop;
    gutter.scrollTop = ta.scrollTop;
    requestAnimationFrame(() => {
      ta.scrollTop = targetTop;
      gutter.scrollTop = ta.scrollTop;
    });
  }

  ta.addEventListener("scroll", () => {
    gutter.scrollTop = ta.scrollTop;
  });
  ta.addEventListener("input", sync);
  sync();
  return { sync, scrollToLine };
}

/** 루비/괄호 표기를 걷어낸 비교용 평문 */
function stripReadingMarkup(line: string): string {
  return line
    .replace(/[｜|]/g, "")
    .replace(/＜[^＞]*＞|<[^>]*>|《[^》]*》/g, "")
    .replace(/（[^）]*）|\([^)]*\)/g, "")
    .replace(/\s+/g, "")
    .trim();
}

/**
 * 가져오기 미리보기의 줄 번호(1-based)를 원문(raw)의 줄 번호(1-based)로 맞춘다.
 * 제목 줄(# ...) 자동 추가나 빈 줄 정리로 줄 번호가 어긋난 경우 텍스트 일치로 가장 가까운 줄을 찾는다.
 */
export function mapPreviewLineToRaw(raw: string, computedText: string, previewLine1Based: number): number {
  const rawLines = normalizeNewlines(raw).replace(/\n$/, "").split("\n");
  const outLines = normalizeNewlines(computedText).replace(/\n$/, "").split("\n");
  if (rawLines.length === 0) return 1;
  const idx = Math.max(0, Math.min(outLines.length - 1, previewLine1Based - 1));
  const outLine = outLines[idx] ?? "";
  if (/^#\s+/.test(outLine.trim())) return 1;

  const hasAutoTitle = outLines.length > 0 && /^#\s+/.test(outLines[0]!.trim()) && !/^#\s+/.test((rawLines[0] ?? "").trim());
  const approxIdx = Math.max(0, Math.min(rawLines.length - 1, idx - (hasAutoTitle ? 1 : 0)));

  const needle = stripReadingMarkup(outLine);
  if (!needle) return approxIdx + 1;

  let bestIdx = -1;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < rawLines.length; i++) {
    if (stripReadingMarkup(rawLines[i]!) === needle) {
      const d = Math.abs(i - approxIdx);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
  }
  return (bestIdx >= 0 ? bestIdx : approxIdx) + 1;
}
