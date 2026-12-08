/**
 * 읽기 고치기 화면 (docs/03 M8). #/reading/<id>?line=N
 * - 클릭: Segment 하나 선택, Shift+클릭: 같은 줄에서 범위 넓히기(이웃한 덩어리를 합쳐 한 읽기를 준다. 예: 八/日 → 八日(ようか)).
 * - Enter 저장, Esc 선택 취소. "원래대로"는 선택 범위에 겹치는 사용자 편집을 지운다.
 * - 저장한 뒤 "이 글의 같은 단어 N곳도 고칠까요?"와 "다른 글에도 적용(사용자 읽기 사전에 저장)"을 묻는다 (docs/06 §4.3, T12).
 * - 단어를 고른 채 D 키(읽기 칸 안에서는 Alt+D) 또는 [사전] 버튼 → 사전 패널 (docs/06 §4.3, §5.3, T14).
 * - 사전 패널의 [단어장에 넣기]로 단어장에 넣는다(문맥 = 지금 글·줄). 단어장 단어에는 밑줄, 복습 대상이면 다른 색 (docs/06 §4.5, T17).
 * - 고른 범위의 한자는 한자 카드(#/kanji/<字>)로 가는 링크로 보인다 (docs/06 §5.3, T19).
 * - ?line=N으로 열면 그 줄을 가운데에 두고 표시한다(단어장·사전 패널의 문장에서 올 때).
 */
import type { Segment } from "../core/text.ts";
import { type TextBody, api } from "./api.ts";
import { DICT_ADD_VOCAB } from "./dictPanel.ts";
import { createSidePanel } from "./sidePanel.ts";
import { esc, practiceHref } from "./dom.ts";
import { type VocabMark, handleAddVocab, vocabApi } from "./vocab-api.ts";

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

/** 단어 API (src/server/ext/words.ts). api.ts는 고치지 않고 여기 둔다. */
async function sendJson<T>(url: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const out = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(out.error ?? `${res.status} ${url}`);
  return out;
}
type Range = { line: number; start: number; end: number };
const wordsApi = {
  same: (id: string, r: Range) =>
    sendJson<{ surface: string; matches: (Range & { reading: string })[] }>(
      `/api/words/same?id=${encodeURIComponent(id)}&line=${r.line}&start=${r.start}&end=${r.end}`,
      "GET",
    ),
  fixSame: (id: string, body: Range & { sha1: string; reading: string }) =>
    sendJson<TextBody & { changed: number }>(`/api/words/same?id=${encodeURIComponent(id)}`, "POST", body),
  saveUserReading: (surface: string, reading: string | null) =>
    sendJson<{ entries: Record<string, string> }>("/api/words/user-readings", "PUT", { surface, reading }),
};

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
        <span class="seg vocab-mark">단어장 단어</span> <span class="seg vocab-mark vocab-due">복습할 단어</span>
        · 클릭: 선택, Shift+클릭: 범위 넓히기(합쳐서 한 읽기), Enter: 저장, Esc: 취소
      </small></p>
      <div class="rlines"></div>
      <div class="edit-panel" hidden>
        <span class="sel-surface"></span>
        <input class="reading-input" aria-label="읽기" lang="ja" autocomplete="off">
        <button class="save">저장</button>
        <button class="reset">원래대로</button>
        <button class="cancel">취소</button>
        <button class="dict-open" title="사전 패널 (D, 읽기 칸에서는 Alt+D)">사전</button>
        <span class="kanji-links"></span>
        <span class="msg" role="status"></span>
      </div>
      <div class="edit-panel bulk-panel" hidden>
        <span class="bulk-q"></span>
        <button class="bulk-text" hidden></button>
        <button class="bulk-all">다른 글에도 적용(사용자 읽기 사전에 저장)</button>
        <button class="bulk-close">닫기</button>
        <span class="bulk-msg"></span>
      </div>
    </section>`;
  const $ = <T extends Element>(q: string) => root.querySelector<T>(q)!;
  const linesEl = $<HTMLDivElement>(".rlines");
  const panel = $<HTMLDivElement>(".edit-panel");
  const input = $<HTMLInputElement>(".reading-input");
  const msg = $<HTMLElement>(".msg");
  const bulk = $<HTMLDivElement>(".bulk-panel");
  const bulkQ = $<HTMLElement>(".bulk-q");
  const bulkText = $<HTMLButtonElement>(".bulk-text");
  const bulkAll = $<HTMLButtonElement>(".bulk-all");
  const bulkMsg = $<HTMLElement>(".bulk-msg");
  /** 옆 패널: 사전 + 가나 입력표 탭(T14). 닫으면 읽기 칸으로 초점을 돌린다 */
  const dict = createSidePanel(() => {
    if (sel) input.focus();
  });
  document.body.append(dict.el);

  /** 단어장 밑줄(T17). 줄 번호 → 자리. 글 sha1이 다르면 쓰지 않는다 */
  let marks = new Map<number, VocabMark[]>();
  let marksSha1 = "";
  async function loadMarks() {
    try {
      const r = await vocabApi.marks(id);
      marks = new Map();
      for (const m of r.marks) marks.set(m.line, [...(marks.get(m.line) ?? []), m]);
      marksSha1 = r.sha1;
    } catch {
      marks = new Map(); // 밑줄은 덤이다
    }
    applyMarks();
  }
  /** Segment가 단어 자리(줄 표기의 코드 포인트 위치)와 겹치면 밑줄 */
  function applyMarks() {
    linesEl.querySelectorAll(".seg.vocab-mark").forEach((e) => {
      e.classList.remove("vocab-mark", "vocab-due");
      e.removeAttribute("title");
    });
    if (marksSha1 !== text.sha1) return;
    for (const [li, ms] of marks) {
      const row = linesEl.querySelector(`.rline[data-line="${li}"]`);
      const segs = text.lines[li]?.segments;
      if (!row || !segs) continue;
      let pos = 0;
      segs.forEach((s, i) => {
        const a = pos;
        pos += [...s.surface].length;
        const hit = ms.filter((m) => m.start < pos && a < m.end);
        if (!hit.length) return;
        const el = row.querySelector(`.seg[data-i="${i}"]`);
        if (!el) return;
        el.classList.add("vocab-mark");
        if (hit.some((m) => m.due)) el.classList.add("vocab-due");
        el.setAttribute("title", `단어장: ${hit.map((m) => m.key.replace("|", " · ")).join(", ")}`);
      });
    }
  }
  const onAddVocab = async (e: Event) => {
    if (await handleAddVocab(e)) void loadMarks();
  };
  dict.el.addEventListener(DICT_ADD_VOCAB, onAddVocab);

  /** 고른 범위의 단어로 사전을 연다. 한 Segment면 단어 색인의 기본형·읽기로, 넓힌 범위면 그 글자열 그대로 찾는다(06 §4.4) */
  async function openDict() {
    if (!sel) return;
    const segs = selectedSegs();
    const surface = segs.map((s) => s.surface).join("");
    const lineSegs = text.lines[sel.line]!.segments;
    const offset = lineSegs.slice(0, sel.from).reduce((n, s) => n + [...s.surface].length, 0);
    const lineStr = lineSegs.map((s) => s.surface).join("");
    const context = { textId: id, line: sel.line, text: lineStr };
    if (segs.length === 1) {
      try {
        const at = await sendJson<{ word: { basic: string; reading: string; start: number; end: number } | null }>(
          `/api/words/at?id=${encodeURIComponent(id)}&line=${sel.line}&offset=${offset}`,
          "GET",
        );
        if (at.word) {
          dict.open(at.word.basic, context, at.word.reading);
          return;
        }
      } catch {
        // 색인을 못 쓰면 글자열로 찾는다
      }
    }
    dict.open(surface, context);
  }

  /** 방금 저장한 범위와 읽기. 같은 단어 묻기에 쓴다. */
  let last: (Range & { surface: string; reading: string }) | null = null;

  function hideBulk() {
    bulk.hidden = true;
    last = null;
  }

  /** 저장 뒤 같은 단어를 묻는다. 같은 글에 다른 자리가 없고 한자가 없으면 묻지 않는다. */
  async function askBulk(r: Range, reading: string) {
    let res;
    try {
      res = await wordsApi.same(id, r);
    } catch {
      return; // 묻기는 덤이다. 실패하면 조용히 넘어간다
    }
    if (sel) return; // 그 사이 다른 것을 골랐다
    const todo = res.matches.filter((m) => m.reading !== reading).length;
    const canDict = isKanjiSurface(res.surface);
    if (todo === 0 && !canDict) return;
    last = { ...r, surface: res.surface, reading };
    bulkQ.textContent = todo > 0 ? `「${res.surface}」(${reading}) — 이 글의 같은 단어 ${todo}곳도 고칠까요?` : `「${res.surface}」(${reading})`;
    bulkText.hidden = todo === 0;
    bulkText.textContent = `${todo}곳 모두 고치기`;
    bulkText.disabled = false;
    bulkAll.hidden = !canDict;
    bulkAll.disabled = false;
    bulkMsg.textContent = "";
    bulkMsg.className = "bulk-msg";
    bulk.hidden = false;
  }

  function bulkError(err: unknown) {
    bulkMsg.textContent = (err as Error).message;
    bulkMsg.className = "bulk-msg msg error";
  }

  function renderLines() {
    linesEl.innerHTML = text.lines
      .map(
        (l, li) =>
          `<div class="rline" data-line="${li}"><span class="ln">${li + 1}</span><span class="segs">${l.segments.map(segHtml).join("")}</span></div>`,
      )
      .join("");
    applyMarks();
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
    // 한자 카드 링크(T19). 같은 글자는 한 번만
    const chars = [...new Set([...segs.map((s) => s.surface).join("")].filter((c) => /\p{Script=Han}/u.test(c)))];
    $<HTMLElement>(".kanji-links").innerHTML = chars.length
      ? `<small>한자 카드</small> ${chars.map((c) => `<a class="kanji-link" lang="ja" href="#/kanji/${encodeURIComponent(c)}" title="한자 카드: ${esc(c)}">${esc(c)}</a>`).join("")}`
      : "";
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
    hideBulk();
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
      // 저장된 읽기(히라가나로 바뀐 것)로 묻는다
      const saved = text.lines[line]?.segments.find((s) => s.user && s.span?.[0] === start && s.span?.[1] === end);
      if (reading !== null && saved) void askBulk({ line, start, end }, saved.reading);
    } catch (err) {
      msg.textContent = (err as Error).message;
      msg.className = "msg error";
    }
  }

  bulkText.addEventListener("click", async () => {
    if (!last) return;
    bulkText.disabled = true;
    try {
      const out = await wordsApi.fixSame(id, { sha1: text.sha1, line: last.line, start: last.start, end: last.end, reading: last.reading });
      text = out;
      renderLines();
      bulkText.hidden = true;
      bulkQ.textContent = `「${last.surface}」(${last.reading})`;
      bulkMsg.textContent = `${out.changed}곳에 적용했습니다`;
      bulkMsg.className = "bulk-msg";
    } catch (err) {
      bulkText.disabled = false;
      bulkError(err);
    }
  });
  bulkAll.addEventListener("click", async () => {
    if (!last) return;
    bulkAll.disabled = true;
    try {
      await wordsApi.saveUserReading(last.surface, last.reading);
      // 사전이 바뀌면 자동 읽기가 다시 채워진다
      text = await api.text(id);
      renderLines();
      // 기본 줄의 경계가 바뀌었을 수 있으므로 같은 글 고치기는 거둔다(같은 단어는 이제 사전 읽기로 채워진다)
      bulkAll.hidden = true;
      bulkText.hidden = true;
      bulkQ.textContent = `「${last.surface}」(${last.reading})`;
      bulkMsg.textContent = "사용자 읽기 사전에 저장했습니다. 다른 글의 자동 읽기에도 쓰입니다";
      bulkMsg.className = "bulk-msg";
    } catch (err) {
      bulkAll.disabled = false;
      bulkError(err);
    }
  });
  $(".bulk-close").addEventListener("click", hideBulk);

  $(".save").addEventListener("click", () => void send(input.value));
  $(".reset").addEventListener("click", () => void send(null));
  $(".cancel").addEventListener("click", () => {
    sel = null;
    markSelection();
  });
  $(".dict-open").addEventListener("click", () => void openDict());
  input.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.altKey && e.code === "KeyD") {
      e.preventDefault();
      void openDict();
    } else if (e.key === "Escape" && dict.isOpen()) {
      e.preventDefault();
      dict.close();
    } else if (e.key === "Enter") {
      e.preventDefault();
      void send(input.value);
    } else if (e.key === "Escape") {
      e.preventDefault();
      sel = null;
      hideBulk();
      markSelection();
    }
  });

  /** 읽기 칸 밖(버튼 등)에 초점이 있을 때 D 키 */
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey || (e.key !== "d" && e.key !== "D")) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.closest("input, textarea, select, [contenteditable]") || dict.el.contains(t))) return;
    if (!sel) return;
    e.preventDefault();
    void openDict();
  };
  document.addEventListener("keydown", onKey);

  renderLines();
  void loadMarks();
  const focusRow = linesEl.querySelector(`.rline[data-line="${focusLine}"]`);
  if (focusLine > 0) focusRow?.classList.add("focus");
  focusRow?.scrollIntoView({ block: "center" });
  return () => {
    document.removeEventListener("keydown", onKey);
    dict.el.remove();
  };
}
