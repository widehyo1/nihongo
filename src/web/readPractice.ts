/**
 * 문맥 기반 한자 독음 연습 화면 (08-reading-practice-design.md M1·M2).
 * 경로: #/read-practice/<id>
 * - 기본 후리가나 숨김. 현재 줄을 강조하고 앞뒤 문맥 줄을 함께 표시한다.
 * - 읽지 못한 단어를 클릭(Shift+클릭으로 범위 확장)하면 해당 범위만 후리가나 표시.
 * - 5단계 자기 평가 → 완료 후 취약 단어 검토 → POST /api/study/cards(tag: reading-weak) → #/study?deck=tag%3Areading-weak.
 */
import "./readPractice.css";
import { toHiragana } from "../core/kana.ts";
import {
  type FuriganaMode,
  RATING_LABEL,
  READING_WEAK_TAG,
  type ReadingEvalRecord,
  type ReadingRating,
  type ReadingSelection,
  collectBadReadings,
  collectUnknownWords,
  collectWeakCandidates,
  hasKanji,
  isSegmentUnread,
  selectedRangeInfo,
  shouldShowRuby,
  summarizeEvaluations,
  tryBuildReadCardKey,
  upsertEvaluation,
} from "../core/readPractice.ts";
import type { Segment } from "../core/text.ts";
import { type TextBody, api } from "./api.ts";
import { esc, readingHref } from "./dom.ts";
import { createSidePanel } from "./sidePanel.ts";
import { studyApi } from "./study-api.ts";

type WordAtResp = {
  word: { basic?: string; reading?: string; surface?: string; pos?: string } | null;
};

async function fetchWordAt(id: string, line: number, offset: number): Promise<WordAtResp["word"]> {
  try {
    const res = await fetch(
      `/api/words/at?id=${encodeURIComponent(id)}&line=${line}&offset=${offset}`,
    );
    if (!res.ok) return null;
    const j = (await res.json()) as WordAtResp;
    return j.word ?? null;
  } catch {
    return null;
  }
}

async function saveSession(body: {
  textId: string;
  title: string;
  sha1: string;
  totalLines: number;
  reachedLine: number;
  completed: boolean;
  items: ReadingEvalRecord[];
}): Promise<void> {
  const res = await fetch("/api/read-practice/sessions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(j.error ?? `세션 저장 실패 (${res.status})`);
  }
}

export async function showReadPractice(root: HTMLElement, id: string): Promise<() => void> {
  root.innerHTML = `<section class="read-practice"><p>글을 불러오는 중…</p></section>`;
  const text: TextBody = await api.text(id);

  if (text.lines.length === 0) {
    root.innerHTML = `<section class="read-practice">
      <header class="rp-header"><h1>독음 연습</h1><span class="rp-title">${esc(text.title)}</span><a href="#/">← 서재</a></header>
      <p>연습할 줄이 없습니다.</p>
    </section>`;
    return () => {};
  }

  let curLine = 0;
  let maxLine = 0;
  let mode: FuriganaMode = "hidden";
  let sel: ReadingSelection | null = null;
  let selWord: { basic?: string; basicReading?: string } | null = null;
  let wordReqSeq = 0;
  let records: ReadingEvalRecord[] = [];
  let finished = false;
  let disposed = false;

  const side = createSidePanel();
  document.body.append(side.el);

  const lineText = (li: number) => text.lines[li]?.segments.map((s) => s.surface).join("") ?? "";

  function ratingAt(li: number, si: number): ReadingRating | null {
    for (let i = records.length - 1; i >= 0; i--) {
      const r = records[i]!;
      if (r.line === li && si >= r.from && si <= r.to) return r.rating;
    }
    return null;
  }

  function renderPractice() {
    const total = text.lines.length;
    const summary = summarizeEvaluations(records);
    root.innerHTML = `
      <section class="read-practice" data-mode="${mode}">
        <header class="rp-header">
          <h1>독음 연습</h1>
          <span class="rp-title">${esc(text.title)}</span>
          <span class="rp-progress">${curLine + 1} / ${total}행 · 평가 ${summary.evaluatedCount}건</span>
          <button type="button" class="rp-finish-btn primary">완료·결과 보기</button>
          <a href="#/">← 서재</a>
        </header>
        <div class="rp-toolbar">
          <div class="rp-mode-group" role="group" aria-label="후리가나 표시">
            <span>후리가나:</span>
            <button type="button" data-mode="hidden" aria-pressed="${mode === "hidden"}">전체 숨김</button>
            <button type="button" data-mode="selected" aria-pressed="${mode === "selected"}">선택만 표시</button>
            <button type="button" data-mode="all" aria-pressed="${mode === "all"}">전체 표시</button>
          </div>
          <span class="rp-help">읽지 못한 단어를 클릭해 후리가나를 확인하세요(Shift+클릭: 범위 확장)</span>
        </div>
        <div class="rp-lines" role="region" aria-label="원문"></div>
        <div class="rp-controls">
          <div class="rp-nav-row">
            <button type="button" class="rp-prev" ${curLine === 0 ? "disabled" : ""}>← 이전 줄</button>
            <button type="button" class="rp-next">${curLine >= total - 1 ? "마지막 줄 완료 →" : "다음 줄 →"}</button>
            <button type="button" class="rp-line-instant" title="후리가나를 보지 않고 현재 줄을 바로 읽었을 때 기록">이 줄 바로 읽음 · 다음</button>
            <span class="rp-spacer"></span>
            <a class="rp-edit-line" href="${readingHref(id, curLine)}">현재 줄 읽기 고치기</a>
          </div>
          <div class="rp-eval-panel" ${sel ? "" : "hidden"}></div>
          <div class="rp-status" role="status"></div>
        </div>
      </section>`;

    renderLines();
    renderEvalPanel();
    wirePracticeEvents();
  }

  function renderLines() {
    const linesEl = root.querySelector<HTMLElement>(".rp-lines");
    if (!linesEl) return;
    linesEl.innerHTML = text.lines
      .map((line, li) => {
        const dist = Math.abs(li - curLine);
        const cls = li === curLine ? "current" : dist <= 2 ? "context-near" : "context-far";
        const segsHtml = line.segments
          .map((seg, si) => {
            const isSel = sel !== null && sel.line === li && si >= sel.from && si <= sel.to;
            const showRt = shouldShowRuby(mode, li, si, sel) && seg.ruby && seg.reading !== "";
            const unread = isSegmentUnread(seg);
            const rated = ratingAt(li, si);
            const classes = ["rp-seg"];
            if (isSel) classes.push("selected");
            if (unread) classes.push("unread");
            if (rated) classes.push(`rated-${rated}`);
            const inner = showRt ? `<ruby>${esc(seg.surface)}<rt>${esc(seg.reading)}</rt></ruby>` : esc(seg.surface);
            return `<span class="${classes.join(" ")}" data-l="${li}" data-i="${si}">${inner}</span>`;
          })
          .join("");
        return `<div class="rp-line ${cls}" data-line="${li}"><span class="rp-ln">${li + 1}</span><div class="rp-text">${segsHtml}</div></div>`;
      })
      .join("");

    const curEl = linesEl.querySelector<HTMLElement>(`.rp-line[data-line="${curLine}"]`);
    curEl?.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior });
  }

  function renderEvalPanel() {
    const panel = root.querySelector<HTMLElement>(".rp-eval-panel");
    if (!panel) return;
    if (!sel) {
      panel.hidden = true;
      panel.innerHTML = "";
      return;
    }
    const lineSegs = text.lines[sel.line]?.segments ?? [];
    const info = selectedRangeInfo(lineSegs, sel.from, sel.to);
    const shown = shouldShowRuby(mode, sel.line, sel.from, sel);
    const basicText =
      selWord?.basic && selWord?.basicReading
        ? `기본형: ${selWord.basic} (${selWord.basicReading})`
        : info.hasUnread
          ? "자동 독음이 비어 있습니다"
          : "";
    panel.hidden = false;
    panel.innerHTML = `
      <div class="rp-sel-info">
        <span class="rp-sel-surface">${esc(info.surface)}</span>
        <span class="rp-sel-reading">${
          info.hasUnread ? "독음 미확정" : shown ? esc(info.reading || "(가나 없음)") : "(후리가나 숨김 중)"
        }</span>
        ${basicText ? `<span class="rp-sel-basic">${esc(basicText)}</span>` : ""}
        ${mode === "all" ? `<span class="rp-sel-warn">전체 표시 중에는 즉시 읽음 비율에 산입되지 않습니다</span>` : ""}
        <button type="button" class="rp-open-dict">사전</button>
        <a class="rp-fix-reading" href="${readingHref(id, sel.line)}">읽기 교정</a>
        <button type="button" class="rp-clear-sel">선택 해제</button>
      </div>
      <div class="rp-rating-btns" role="group" aria-label="자기 평가">
        <button type="button" data-rating="instant">${esc(RATING_LABEL.instant)}</button>
        <button type="button" data-rating="hesitated">${esc(RATING_LABEL.hesitated)}</button>
        <button type="button" data-rating="recognized_by_reading">${esc(RATING_LABEL.recognized_by_reading)}</button>
        <button type="button" data-rating="unknown_word">${esc(RATING_LABEL.unknown_word)}</button>
        <button type="button" data-rating="bad_reading">${esc(RATING_LABEL.bad_reading)}</button>
      </div>`;

    panel.querySelector<HTMLButtonElement>(".rp-open-dict")?.addEventListener("click", () => {
      if (!sel) return;
      const queryWord = selWord?.basic || info.surface;
      const reading = selWord?.basicReading || (info.hasUnread ? null : info.reading || null);
      side.open(queryWord, { textId: id, line: sel.line, text: lineText(sel.line) }, reading);
    });

    panel.querySelector<HTMLButtonElement>(".rp-clear-sel")?.addEventListener("click", () => {
      sel = null;
      selWord = null;
      renderLines();
      renderEvalPanel();
    });

    panel.querySelectorAll<HTMLButtonElement>(".rp-rating-btns button[data-rating]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const rating = btn.dataset.rating as ReadingRating;
        recordSelectionRating(rating);
      });
    });
  }

  function setStatus(msg: string, isError = false) {
    const el = root.querySelector<HTMLElement>(".rp-status");
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle("error", isError);
  }

  async function lookupSelectionWord(curSel: ReadingSelection) {
    const my = ++wordReqSeq;
    selWord = null;
    const lineSegs = text.lines[curSel.line]?.segments ?? [];
    const offset = lineSegs.slice(0, curSel.from).reduce((n, s) => n + [...s.surface].length, 0);
    const word = await fetchWordAt(id, curSel.line, offset);
    if (disposed || my !== wordReqSeq) return;
    if (word?.basic && word?.reading) {
      selWord = { basic: word.basic, basicReading: toHiragana(word.reading) };
      renderEvalPanel();
    }
  }

  function selectSegment(li: number, si: number, extend: boolean) {
    curLine = li;
    if (li > maxLine) maxLine = li;
    if (extend && sel && sel.line === li) {
      sel = { line: li, from: Math.min(sel.from, si), to: Math.max(sel.to, si) };
    } else {
      sel = { line: li, from: si, to: si };
    }
    if (mode === "hidden") mode = "selected";
    const curSel = sel;
    renderPractice();
    void lookupSelectionWord(curSel);
  }

  function recordSelectionRating(rating: ReadingRating) {
    if (!sel) return;
    const lineSegs = text.lines[sel.line]?.segments ?? [];
    const info = selectedRangeInfo(lineSegs, sel.from, sel.to);
    const shown = shouldShowRuby(mode, sel.line, sel.from, sel);
    const singleSeg = sel.from === sel.to;
    const basic = singleSeg && selWord?.basic ? selWord.basic : info.surface;
    const basicReading = singleSeg && selWord?.basicReading ? selWord.basicReading : info.reading;
    const cardKey = info.hasUnread ? undefined : tryBuildReadCardKey(basic, basicReading);

    const rec: ReadingEvalRecord = {
      line: sel.line,
      from: sel.from,
      to: sel.to,
      surface: info.surface,
      contextReading: info.reading,
      basic: basic || undefined,
      basicReading: basicReading || undefined,
      cardKey,
      rating,
      furiganaMode: mode,
      furiganaShown: shown,
      at: new Date().toISOString(),
    };
    records = upsertEvaluation(records, rec);

    if (rating === "unknown_word") {
      side.open(
        basic || info.surface,
        { textId: id, line: sel.line, text: lineText(sel.line) },
        basicReading || null,
      );
      setStatus(`"${info.surface}" → 모르는 단어로 기록했습니다. 옆 사전 패널에서 단어장에 담을 수 있습니다.`);
    } else if (rating === "bad_reading") {
      setStatus(`"${info.surface}" → 독음 오류·미확정으로 평가에서 제외했습니다. [읽기 교정]에서 고칠 수 있습니다.`);
    } else {
      setStatus(`"${info.surface}" → ${RATING_LABEL[rating]} 기록됨`);
    }

    sel = null;
    selWord = null;
    renderPractice();
    // renderPractice()가 DOM을 다시 그리므로 상태 문구를 유지한다
    const msg =
      rating === "unknown_word"
        ? `"${info.surface}" → 모르는 단어로 기록했습니다. 사전 패널에서 단어장에 담을 수 있습니다.`
        : rating === "bad_reading"
          ? `"${info.surface}" → 독음 오류·미확정(평가 제외) 기록됨`
          : `"${info.surface}" → ${RATING_LABEL[rating]} 기록됨`;
    setStatus(msg);
  }

  function markCurrentLineInstantAndNext() {
    if (mode === "all") {
      moveLine(1);
      setStatus("후리가나 전체 표시 중에는 즉시 읽음으로 자동 기록하지 않습니다.");
      return;
    }
    const segs = text.lines[curLine]?.segments ?? [];
    const now = new Date().toISOString();
    let added = 0;
    segs.forEach((seg: Segment, si: number) => {
      if (!hasKanji(seg.surface) || isSegmentUnread(seg)) return;
      if (ratingAt(curLine, si) !== null) return;
      records = upsertEvaluation(records, {
        line: curLine,
        from: si,
        to: si,
        surface: seg.surface,
        contextReading: toHiragana(seg.reading),
        basic: seg.surface,
        basicReading: toHiragana(seg.reading),
        cardKey: tryBuildReadCardKey(seg.surface, seg.reading),
        rating: "instant",
        furiganaMode: mode,
        furiganaShown: false,
        at: now,
      });
      added++;
    });
    if (curLine >= text.lines.length - 1) {
      void finishSession(true);
    } else {
      curLine++;
      if (curLine > maxLine) maxLine = curLine;
      sel = null;
      selWord = null;
      renderPractice();
      setStatus(added > 0 ? `${curLine}행 한자 ${added}건 즉시 읽음 기록` : `${curLine}행 넘김`);
    }
  }

  function moveLine(delta: number) {
    const next = curLine + delta;
    if (next < 0) return;
    if (next >= text.lines.length) {
      void finishSession(true);
      return;
    }
    curLine = next;
    if (curLine > maxLine) maxLine = curLine;
    sel = null;
    selWord = null;
    renderPractice();
  }

  function wirePracticeEvents() {
    root.querySelectorAll<HTMLButtonElement>(".rp-mode-group button[data-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        mode = btn.dataset.mode as FuriganaMode;
        renderPractice();
      });
    });

    root.querySelector<HTMLButtonElement>(".rp-prev")?.addEventListener("click", () => moveLine(-1));
    root.querySelector<HTMLButtonElement>(".rp-next")?.addEventListener("click", () => moveLine(1));
    root.querySelector<HTMLButtonElement>(".rp-line-instant")?.addEventListener("click", markCurrentLineInstantAndNext);
    root.querySelector<HTMLButtonElement>(".rp-finish-btn")?.addEventListener("click", () => void finishSession(curLine >= text.lines.length - 1));

    root.querySelector<HTMLElement>(".rp-lines")?.addEventListener("click", (e) => {
      const segEl = (e.target as Element).closest<HTMLElement>(".rp-seg");
      if (!segEl) return;
      const li = Number(segEl.dataset.l);
      const si = Number(segEl.dataset.i);
      if (Number.isInteger(li) && Number.isInteger(si)) {
        selectSegment(li, si, (e as MouseEvent).shiftKey);
      }
    });
  }

  async function finishSession(completed: boolean) {
    if (finished) return;
    finished = true;
    sel = null;
    selWord = null;

    let saveError = "";
    try {
      await saveSession({
        textId: id,
        title: text.title,
        sha1: text.sha1,
        totalLines: text.lines.length,
        reachedLine: maxLine,
        completed,
        items: records,
      });
    } catch (e) {
      saveError = (e as Error).message;
    }
    if (disposed) return;
    renderResult(saveError);
  }

  function renderResult(saveError: string) {
    const summary = summarizeEvaluations(records);
    const weak = collectWeakCandidates(records);
    const unknown = collectUnknownWords(records);
    const bad = collectBadReadings(records);
    const weakDeckHref = `#/study?deck=${encodeURIComponent(`tag:${READING_WEAK_TAG}`)}`;

    root.innerHTML = `
      <section class="read-practice rp-result">
        <header class="rp-header">
          <h1>독음 연습 결과</h1>
          <span class="rp-title">${esc(text.title)}</span>
          <a href="#/">← 서재</a>
        </header>
        ${saveError ? `<p class="rp-status error">세션 기록 저장 실패: ${esc(saveError)} (후보 등록과 복습은 계속 진행할 수 있습니다)</p>` : ""}
        <div class="rp-stats">
          <div class="rp-stat"><div class="label">평가한 단어</div><div class="val">${summary.evaluatedCount}건</div></div>
          <div class="rp-stat"><div class="label">즉시 읽음 비율(숨김 기준)</div><div class="val">${summary.instantRate}%</div></div>
          <div class="rp-stat"><div class="label">독음 보고 알아본 단어</div><div class="val">${summary.recognizedByReadingCount}건</div></div>
          <div class="rp-stat"><div class="label">고민 후 읽음</div><div class="val">${summary.counts.hesitated}건</div></div>
          <div class="rp-stat"><div class="label">모르는 단어</div><div class="val">${summary.counts.unknown_word}건</div></div>
        </div>

        <div class="rp-section">
          <h2>독음 복습 후보 (${weak.length}건)</h2>
          ${
            weak.length === 0
              ? `<p class="rp-help">등록할 독음 취약 단어가 없습니다.</p>`
              : `<p class="rp-help">기본형과 읽기를 확인한 뒤 선택 항목을 복습 카드(<code>${READING_WEAK_TAG}</code>)로 등록하세요. 기존 카드의 복습 일정은 유지됩니다.</p>
                 <table class="rp-card-table">
                   <thead><tr><th>선택</th><th>우선순위</th><th>원문 표기</th><th>기본형</th><th>기본형 읽기(히라가나)</th><th>출현</th></tr></thead>
                   <tbody>
                     ${weak
                       .map(
                         (c, idx) => `<tr data-idx="${idx}">
                           <td><input type="checkbox" class="rp-pick" ${c.needsConfirmation ? "" : "checked"}></td>
                           <td><span class="rp-badge ${c.priority}">${c.priority === "high" ? "최우선" : "복습"}</span>${
                             c.needsConfirmation ? ` <span class="rp-badge warn">확인 필요</span>` : ""
                           }</td>
                           <td>${esc(c.surface)} <small>(${esc(c.contextReading || "미확정")})</small></td>
                           <td><input type="text" class="rp-basic" value="${esc(c.basic)}" lang="ja" aria-label="기본형"></td>
                           <td><input type="text" class="rp-reading" value="${esc(c.basicReading)}" lang="ja" aria-label="기본형 읽기"></td>
                           <td>${c.occurrences.map((o) => `${o.line + 1}행`).join(", ")}</td>
                         </tr>`,
                       )
                       .join("")}
                   </tbody>
                 </table>
                 <div class="rp-result-actions" style="margin-top:10px">
                   <button type="button" class="rp-register-btn primary">선택한 단어 복습 카드에 등록</button>
                   <span class="rp-register-msg rp-status" role="status"></span>
                 </div>`
          }
        </div>

        ${
          unknown.length > 0
            ? `<div class="rp-section">
                <h2>의미까지 모르는 단어 (${unknown.length}건)</h2>
                <ul>${unknown
                  .map(
                    (u, idx) => `<li>${esc(u.surface)} (${esc(u.contextReading || "독음 없음")}) · ${u.line + 1}행
                      <button type="button" class="rp-unknown-dict" data-u="${idx}">사전·단어장</button></li>`,
                  )
                  .join("")}</ul>
              </div>`
            : ""
        }

        ${
          bad.length > 0
            ? `<div class="rp-section">
                <h2>독음 오류·미확정 (${bad.length}건, 평가 제외)</h2>
                <ul>${bad
                  .map(
                    (b) => `<li>${esc(b.surface)} · ${b.line + 1}행 <a href="${readingHref(id, b.line)}">읽기 교정으로 이동</a></li>`,
                  )
                  .join("")}</ul>
              </div>`
            : ""
        }

        <div class="rp-result-actions">
          <a class="rp-study-weak primary" href="${weakDeckHref}">독음 취약 덱 복습하기</a>
          <button type="button" class="rp-restart">다시 연습</button>
          <a href="#/">서재로</a>
        </div>
      </section>`;

    root.querySelector<HTMLButtonElement>(".rp-register-btn")?.addEventListener("click", async () => {
      const msgEl = root.querySelector<HTMLElement>(".rp-register-msg")!;
      const rows = [...root.querySelectorAll<HTMLTableRowElement>(".rp-card-table tbody tr")];
      const toAdd: { key: string; tags: string[] }[] = [];
      const seenKeys = new Set<string>();
      const invalid: string[] = [];
      for (const row of rows) {
        if (!row.querySelector<HTMLInputElement>(".rp-pick")?.checked) continue;
        const basic = row.querySelector<HTMLInputElement>(".rp-basic")?.value.trim() ?? "";
        const reading = row.querySelector<HTMLInputElement>(".rp-reading")?.value.trim() ?? "";
        const key = tryBuildReadCardKey(basic, reading);
        if (!key) {
          invalid.push(basic || "(빈 항목)");
          continue;
        }
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        toAdd.push({ key, tags: [READING_WEAK_TAG, `text:${id}`] });
      }
      if (invalid.length > 0) {
        msgEl.textContent = `기본형·히라가나 읽기를 확인하세요: ${invalid.join(", ")}`;
        msgEl.classList.add("error");
        return;
      }
      if (toAdd.length === 0) {
        msgEl.textContent = "등록할 단어를 선택하세요.";
        msgEl.classList.remove("error");
        return;
      }
      try {
        const res = await studyApi.addCards(toAdd);
        const existing = toAdd.length - res.added;
        msgEl.textContent = `등록 완료: 새 카드 ${res.added}개${existing > 0 ? `, 기존 카드 태그 병합 ${existing}개` : ""}`;
        msgEl.classList.remove("error");
      } catch (e) {
        msgEl.textContent = `등록 실패: ${(e as Error).message}`;
        msgEl.classList.add("error");
      }
    });

    root.querySelectorAll<HTMLButtonElement>(".rp-unknown-dict").forEach((btn) => {
      btn.addEventListener("click", () => {
        const u = unknown[Number(btn.dataset.u)];
        if (!u) return;
        side.open(u.basic || u.surface, { textId: id, line: u.line, text: lineText(u.line) }, u.basicReading || u.contextReading || null);
      });
    });

    root.querySelector<HTMLButtonElement>(".rp-restart")?.addEventListener("click", () => {
      curLine = 0;
      maxLine = 0;
      mode = "hidden";
      sel = null;
      selWord = null;
      records = [];
      finished = false;
      renderPractice();
    });
  }

  function onKeyDown(e: KeyboardEvent) {
    if (finished || e.ctrlKey || e.metaKey || e.altKey) return;
    if (side.isOpen() && side.el.contains(e.target as Node)) return;
    if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select")) return;
    if (e.key === "ArrowDown" || e.key === "j") {
      e.preventDefault();
      moveLine(1);
    } else if (e.key === "ArrowUp" || e.key === "k") {
      e.preventDefault();
      moveLine(-1);
    } else if (e.key === "Escape" && sel) {
      e.preventDefault();
      sel = null;
      selWord = null;
      renderLines();
      renderEvalPanel();
    }
  }
  window.addEventListener("keydown", onKeyDown);

  renderPractice();

  return () => {
    disposed = true;
    window.removeEventListener("keydown", onKeyDown);
    side.el.remove();
  };
}
