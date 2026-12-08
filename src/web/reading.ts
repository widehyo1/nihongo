/**
 * 읽기 고치기 화면 (docs/03 M8). #/reading/<id>?line=N
 * - 클릭: Segment 하나 선택, Shift+클릭: 같은 줄에서 범위 넓히기(이웃한 덩어리를 합쳐 한 읽기를 준다. 예: 八/日 → 八日(ようか)).
 * - Enter 저장, Esc 선택 취소. "원래대로"는 선택 범위에 겹치는 사용자 편집을 지운다.
 */
import type { Segment } from "../core/text.ts";
import { type TextBody, api } from "./api.ts";
import { esc, practiceHref } from "./dom.ts";

const isKanjiSurface = (s: string) => /[\p{Script=Han}々〆ヶ]/u.test(s);

function kind(s: Segment): string {
  if (s.user) return "user";
  if (s.ruby && s.auto) return "auto";
  if (s.ruby) return "file";
  if (s.reading === "" && isKanjiSurface(s.surface)) return "unread";
  return "plain";
}

function segHtml(s: Segment, i: number): string {
  const inner = s.ruby ? `<ruby>${esc(s.surface)}<rt>${esc(s.reading)}</rt></ruby>` : esc(s.surface);
  return `<span class="seg ${kind(s)}" data-i="${i}">${inner}</span>`;
}

type Selection = { line: number; from: number; to: number };

export async function showReading(root: HTMLElement, id: string, focusLine = 0): Promise<() => void> {
  let text: TextBody = await api.text(id);
  let sel: Selection | null = null;

  root.innerHTML = `
    <section class="reading">
      <header>
        <h1>읽기 고치기</h1><span class="title">${esc(text.title)}</span>
        <a href="#/">← 목록</a>
        <a class="practice-link" href="${practiceHref(id)}">연습하기</a>
      </header>
      <p class="legend"><small>
        <span class="seg auto">자동</span> <span class="seg file">본문 루비·읽기 파일</span>
        <span class="seg user">고친 읽기</span> <span class="seg unread">읽기 없음</span>
        · 클릭: 선택, Shift+클릭: 범위 넓히기(합쳐서 한 읽기), Enter: 저장, Esc: 취소
      </small></p>
      <div class="rlines"></div>
      <div class="edit-panel" hidden>
        <span class="sel-surface"></span>
        <input class="reading-input" aria-label="읽기" lang="ja" autocomplete="off">
        <button class="save">저장</button>
        <button class="reset">원래대로</button>
        <button class="cancel">취소</button>
        <span class="msg" role="status"></span>
      </div>
    </section>`;
  const $ = <T extends Element>(q: string) => root.querySelector<T>(q)!;
  const linesEl = $<HTMLDivElement>(".rlines");
  const panel = $<HTMLDivElement>(".edit-panel");
  const input = $<HTMLInputElement>(".reading-input");
  const msg = $<HTMLElement>(".msg");

  function renderLines() {
    linesEl.innerHTML = text.lines
      .map(
        (l, li) =>
          `<div class="rline" data-line="${li}"><span class="ln">${li + 1}</span><span class="segs">${l.segments.map(segHtml).join("")}</span></div>`,
      )
      .join("");
    markSelection();
  }

  function selectedSegs(): Segment[] {
    if (!sel) return [];
    return text.lines[sel.line]!.segments.slice(sel.from, sel.to + 1);
  }

  function markSelection() {
    linesEl.querySelectorAll(".seg.selected").forEach((e) => e.classList.remove("selected"));
    if (!sel) {
      panel.hidden = true;
      return;
    }
    const row = linesEl.querySelector(`.rline[data-line="${sel.line}"]`)!;
    for (let i = sel.from; i <= sel.to; i++) row.querySelector(`.seg[data-i="${i}"]`)?.classList.add("selected");
    const segs = selectedSegs();
    panel.hidden = false;
    $<HTMLElement>(".sel-surface").textContent = segs.map((s) => s.surface).join("");
    input.value = segs.map((s) => s.reading || s.surface).join("");
    $<HTMLButtonElement>(".reset").disabled = !segs.some((s) => s.user);
    input.focus();
    input.select();
  }

  linesEl.addEventListener("click", (e) => {
    const segEl = (e.target as Element).closest<HTMLElement>(".seg");
    const rowEl = segEl?.closest<HTMLElement>(".rline");
    if (!segEl || !rowEl) return;
    const line = Number(rowEl.dataset.line);
    const i = Number(segEl.dataset.i);
    if (e.shiftKey && sel && sel.line === line) sel = { line, from: Math.min(sel.from, i), to: Math.max(sel.to, i) };
    else sel = { line, from: i, to: i };
    msg.textContent = "";
    markSelection();
  });

  async function send(reading: string | null) {
    if (!sel) return;
    const segs = selectedSegs();
    const start = segs[0]!.span![0];
    const end = segs.at(-1)!.span![1];
    try {
      text = await api.putReading(id, { sha1: text.sha1, line: sel.line, start, end, reading });
      const line = sel.line;
      sel = null;
      renderLines();
      msg.textContent = "";
      linesEl.querySelector(`.rline[data-line="${line}"]`)?.classList.add("saved");
    } catch (err) {
      msg.textContent = (err as Error).message;
      msg.className = "msg error";
    }
  }

  $(".save").addEventListener("click", () => void send(input.value));
  $(".reset").addEventListener("click", () => void send(null));
  $(".cancel").addEventListener("click", () => {
    sel = null;
    markSelection();
  });
  input.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") {
      e.preventDefault();
      void send(input.value);
    } else if (e.key === "Escape") {
      e.preventDefault();
      sel = null;
      markSelection();
    }
  });

  renderLines();
  linesEl.querySelector(`.rline[data-line="${focusLine}"]`)?.scrollIntoView({ block: "center" });
  return () => {};
}
