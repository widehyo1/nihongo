/**
 * 원문 수정·가져오기 미리보기용 "앱에서 보일 모양" 렌더러.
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

export function renderPreviewLines(lines: PreviewLine[]): string {
  return lines
    .map((l) => {
      if (l.kind === "title") return `<div class="ol title">${esc(l.title)}</div>`;
      if (l.kind === "blank") return `<div class="ol">&nbsp;</div>`;
      return `<div class="ol">${l.segments.map(segPreviewHtml).join("")}</div>`;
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

  function update(text: string, opts: { immediate?: boolean; delayMs?: number; renderLocalFirst?: boolean } = {}) {
    const my = ++seq;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (opts.renderLocalFirst) {
      const el = getContainer();
      if (el) el.innerHTML = renderPreviewLines(localPreviewLines(text));
    }
    const run = async () => {
      timer = null;
      try {
        const { lines } = await api.previewReadings(text);
        if (my !== seq) return;
        const el = getContainer();
        if (el) el.innerHTML = renderPreviewLines(lines);
      } catch {
        if (my !== seq) return;
        const el = getContainer();
        if (el && !opts.renderLocalFirst) el.innerHTML = renderPreviewLines(localPreviewLines(text));
      }
    };
    if (opts.immediate) void run();
    else timer = setTimeout(() => void run(), opts.delayMs ?? 180);
  }

  return { update, cancel };
}
