/**
 * 연습 화면 (원본 01 §3 / docs/02 §5.2 / docs/03 M4, M5).
 * 원문 줄과 입력 줄의 쌍을 쪽당 linesPerPage개 보여 주고, 정확도·타/분 게이지와 쪽, 경과 시간을 표시한다.
 * 끝나거나 Esc로 그만두면 결과를 보여 주고 기록을 저장한다.
 * 결과 화면에서 틀린 글자가 든 단어를 사전 패널로 열거나 단어장에 넣는다(docs/06 §5.3, T19). 연습 중에는 사전을 열지 않는다(06 §9-1).
 */
import { type InputMode, type Mode, type Session, createSession, dispatch, snapshot } from "../core/session.ts";
import { summarize } from "../core/summary.ts";
import { type Segment, buildTargetIme } from "../core/text.ts";
import { api } from "./api.ts";
import { DICT_ADD_VOCAB } from "./dictPanel.ts";
import { esc, fmtTime, preferredInput, readingHref } from "./dom.ts";
import { createSidePanel } from "./sidePanel.ts";
import { canvasMeasure, layoutLines } from "./layout.ts";
import { missedPlaces, missedWords } from "./missed.ts";
import { type ResultView, renderResult } from "./result.ts";
import { typedHtml } from "./typed.ts";
import { handleAddVocab, toast, vocabApi } from "./vocab-api.ts";

/** 입력 줄 글꼴 비율(style.css의 .typed font-size와 맞춘다). 읽기 폭이 입력 줄에 들어가도록 줄 나누기에 쓴다. */
const INPUT_SCALE = 0.8;

/** 원문 줄. Segment마다 data-s(화면 줄 안 번호)를 달아, 시작 전에 단어를 눌러 사전을 열 수 있게 한다 */
function srcHtml(segs: Segment[]): string {
  return segs
    .map((s, i) => (s.ruby ? `<ruby data-s="${i}">${esc(s.surface)}<rt>${esc(s.reading)}</rt></ruby>` : `<span data-s="${i}">${esc(s.surface)}</span>`))
    .join("");
}

export async function showPractice(
  root: HTMLElement,
  id: string,
  mode: Mode,
  from = 0,
  seg = 0,
  inputOverride?: InputMode,
): Promise<() => void> {
  const [config, text, entries] = await Promise.all([api.config(), api.text(id), api.texts()]);
  const inputMode: InputMode = inputOverride ?? preferredInput() ?? config.inputMode;
  const ime = inputMode === "ime";
  const prevBestKpm = entries.find((e) => e.id === id)?.best?.kpm;
  const per = config.linesPerPage;
  const startLine = Math.min(from, Math.max(text.lines.length - 1, 0));
  const startSeg = Math.min(seg, Math.max((text.lines[startLine]?.segments.length ?? 1) - 1, 0));
  root.innerHTML = `
    <section class="practice">
      <header class="status" data-testid="status">
        <button type="button" class="exit-btn" tabindex="-1"></button>
        <span class="title">${mode === "test" ? `<b class="badge">検定 ${Math.round(config.testSeconds / 60 * 10) / 10}分</b> ` : ""}${esc(text.title)}${startLine > 0 || startSeg > 0 ? ` <small>(${startLine + 1}행${startSeg > 0 ? " 중간" : ""}부터)</small>` : ""}</span>
        <label>정확도 <meter class="acc" min="0" max="100"></meter> <b class="acc-v">0%</b></label>
        <label>현재 <meter class="kpm" min="0" max="${config.gaugeMaxKpm}"></meter> <b class="kpm-v">0타/분</b></label>
        <span class="page"></span>
        <span class="timer" data-testid="timer">00:00</span>
        <button type="button" class="kana-toggle" tabindex="-1" title="가나 입력표 열기·닫기 (Tab)">あ 입력표 <kbd>Tab</kbd></button>
      </header>
      <div class="ime-warn" hidden>IME가 켜져 있습니다. 로마자 입력 모드에서는 IME를 끄세요.</div>
      <div class="mode-note"><small>입력: ${ime ? "IME 확정 비교 (변환해서 확정한 글자를 원문과 비교)" : "로마자 직접 입력"}</small></div>
      <div class="lines"></div>
      <footer>Enter 다음 줄 · Backspace 지우기 · Esc 그만두기(결과 저장) · Tab 가나 입력표
        <span class="dict-hint">· 시작 전에 단어를 누르면 사전</span>
        <a class="reading-link" href="${readingHref(id, startLine)}">읽기 고치기</a></footer>
      <div class="overlay" hidden></div>
    </section>`;
  const $ = <T extends Element>(sel: string) => root.querySelector<T>(sel)!;
  const linesEl = $<HTMLDivElement>(".lines");
  const status = $<HTMLElement>(".status");
  const overlay = $<HTMLDivElement>(".overlay");

  // 원문 줄 글꼴로 폭을 잰다.
  const probe = document.createElement("div");
  probe.className = "line";
  probe.innerHTML = `<div class="src">あ</div>`;
  linesEl.append(probe);
  const font = getComputedStyle(probe.firstElementChild!).font;
  probe.remove();
  // 이어 치기: 시작 문단은 startSeg번째 Segment부터. Segment 객체는 원본과 같은 참조라 위치를 되찾을 수 있다.
  const practiceLines = text.lines.slice(startLine).map((l, i) => (i === 0 ? { segments: l.segments.slice(startSeg) } : l));
  const layout = layoutLines(practiceLines, {
    maxWidth: linesEl.clientWidth - 32,
    measure: canvasMeasure(font),
    // 로마자 모드는 입력 줄에 읽기(가나)가 들어가야 하므로 루비 폭을 입력 글꼴 비율로 잰다.
    rubyScale: ime ? 0.5 : Math.max(0.5, INPUT_SCALE),
    linesPerPage: per,
  });
  /** 화면 줄 → 원문 줄 번호(전체 기준)와 그 줄 안의 Segment 번호 */
  const positionOf = (displayIdx: number) => {
    const d = layout.lines[displayIdx]!;
    const line = startLine + d.source;
    const segIdx = text.lines[line]!.segments.indexOf(d.segments[0]!);
    return { line, seg: Math.max(segIdx, 0) };
  };

  const targets = ime ? layout.lines.map((d) => buildTargetIme(d.segments, config.punctMap)) : layout.targets;
  let session: Session = createSession(targets, {
    linesPerPage: per,
    mode,
    testMs: config.testSeconds * 1000,
    punct: config.punctMap,
    inputMode,
    enterOnly: config.enterOnly,
    autoAdvance: config.autoAdvance,
  });
  /** 자유 연습에서 쪽마다 결과 보기(resultPerPage). 보는 동안 세션을 멈춘다. */
  const perPageResult = config.resultPerPage && mode === "free";
  let pageResultShownFor = -1;

  // IME 모드: 현재 입력 줄 안에 실제 <input>을 두고, 조합은 브라우저가 그리게 한다.
  const imeInput = document.createElement("input");
  imeInput.className = "ime-input";
  imeInput.lang = "ja";
  imeInput.autocomplete = "off";
  imeInput.spellcheck = false;
  imeInput.setAttribute("aria-label", "입력");
  let composing = false;
  // 옆 패널: 가나 입력표 + 사전 탭(T14). 사전은 시작 전·결과 화면에서만(06 §9-1)
  const side = createSidePanel(() => {
    if (ime && session.finishedAt === null) imeInput.focus();
  });
  root.querySelector(".practice")!.append(side.el);
  side.el.addEventListener(DICT_ADD_VOCAB, async (ev) => {
    const word = await handleAddVocab(ev);
    if (word) markAdded(word.key);
  });
  $<HTMLButtonElement>(".kana-toggle").addEventListener("click", (e) => {
    (e.currentTarget as HTMLButtonElement).blur();
    side.toggleKana();
  });
  let renderedPage = -1;
  let result: ResultView | null = null;

  function setText(el: HTMLElement, next: string) {
    if (el.textContent !== next) el.textContent = next;
  }

  function renderStatus(now: number) {
    const snap = snapshot(session, now);
    $<HTMLMeterElement>(".acc").value = snap.accuracy;
    setText($<HTMLElement>(".acc-v"), `${Math.round(snap.accuracy)}%`);
    $<HTMLMeterElement>(".kpm").value = snap.kpm;
    setText($<HTMLElement>(".kpm-v"), `${Math.round(snap.kpm)}타/분`);
    setText($<HTMLElement>(".page"), `${snap.page}쪽 / 총 ${snap.totalPages}쪽`);
    setText($<HTMLElement>(".timer"), fmtTime(snap.remainingMs ?? snap.elapsedMs));
    status.dataset.accuracy = snap.accuracy.toFixed(2);
    status.dataset.kpm = snap.kpm.toFixed(1);
    status.dataset.page = `${snap.page}/${snap.totalPages}`;
    return snap;
  }

  function showResult() {
    if (!result) return;
    overlay.hidden = false;
    overlay.innerHTML = renderResult(result);
  }

  /** 끝났을 때 한 번: 결과를 만들고 기록을 저장한다. */
  async function onFinished() {
    const summary = summarize(session);
    const editLine = session.lineIdx < layout.lines.length ? positionOf(session.lineIdx).line : startLine;
    result = {
      title: text.title,
      summary,
      totalLines: layout.lines.length,
      prevBestKpm,
      saved: "saving",
      readingHref: readingHref(id, editLine),
    };
    if (session.startedAt === null || session.history.length === 0) {
      result.saved = "skipped";
      showResult();
      return;
    }
    showResult();
    void loadMissed();
    try {
      await api.postResult({
        ts: new Date().toISOString(),
        text: id,
        text_sha1: text.sha1,
        mode,
        input: inputMode,
        from_line: startLine,
        next_line: summary.completed ? 0 : positionOf(session.lineIdx).line,
        next_seg: summary.completed ? 0 : positionOf(session.lineIdx).seg,
        completed: summary.completed,
        elapsed_ms: Math.round(summary.elapsedMs),
        kpm: summary.kpm,
        cpm: summary.cpm,
        accuracy: summary.accuracy,
        lines_done: summary.linesDone,
        typos: summary.typos,
      });
      result.saved = "saved";
    } catch (e) {
      result.saved = { error: (e as Error).message };
    }
    showResult();
  }

  /** 틀린 글자가 든 단어(T19)를 찾아 결과에 더한다 */
  async function loadMissed() {
    const places = missedPlaces(session, (di) => positionOf(di).line, (line) => text.lines[line]?.segments ?? []);
    if (!places.length || !result) return;
    result.missed = "loading";
    showResult();
    const words = await missedWords(id, places);
    if (!result) return;
    result.missed = words;
    showResult();
  }

  /** 결과 화면의 사전 패널. 처음 누를 때 만든다 */
  const added = new Set<string>();
  const lineText = (line: number) => (text.lines[line]?.segments ?? []).map((s) => s.surface).join("");
  function markAdded(key: string) {
    added.add(key);
    if (result) result.added = added;
    showResult();
  }
  overlay.addEventListener("click", async (e) => {
    const btn = (e.target as Element).closest<HTMLButtonElement>(".missed-dict, .missed-add");
    if (!btn || !result || !Array.isArray(result.missed)) return;
    const w = result.missed[Number(btn.dataset.i)];
    if (!w) return;
    const context = { textId: id, line: w.line, text: lineText(w.line) };
    if (btn.classList.contains("missed-dict")) {
      side.open(w.word, context, w.reading);
      return;
    }
    btn.disabled = true;
    try {
      const out = await vocabApi.add({ key: w.key, context });
      toast(out.created ? `단어장에 넣었습니다: ${out.word.word}` : `이미 단어장에 있습니다: ${out.word.word}`);
      markAdded(w.key);
    } catch (err) {
      btn.disabled = false;
      toast(`단어장에 넣지 못했습니다: ${(err as Error).message}`, true);
    }
  });

  function render() {
    const snap = renderStatus(performance.now());
    // 읽기 고치기는 시작 전에만(친 뒤에 목표가 바뀌면 판정이 어긋난다). 끝난 뒤에는 결과 화면의 링크를 쓴다.
    $<HTMLElement>("footer .reading-link").hidden = session.startedAt !== null;
    // 사전은 연습 중에 열지 않는다(06 §9-1). 시작하면 사전 탭을 닫고 막는다.
    const dictOk = session.startedAt === null || session.finishedAt !== null;
    // 나가기 버튼: 치는 중이면 '그만두기'(기록 저장 후 결과), 아니면 서재로
    const running = session.startedAt !== null && session.finishedAt === null;
    exitBtn.textContent = running ? "■ 그만두기" : "← 서재";
    exitBtn.title = running ? "그만두고 기록을 저장한 뒤 결과를 봅니다 (Esc)" : "서재로 돌아갑니다 (Esc)";
    exitBtn.classList.toggle("running", running);
    side.setDictAllowed(dictOk);
    $<HTMLElement>("footer .dict-hint").hidden = session.startedAt !== null;
    if (snap.finished) return;
    const start = (snap.page - 1) * per;
    if (renderedPage !== snap.page) {
      renderedPage = snap.page;
      linesEl.innerHTML = layout.lines
        .slice(start, start + per)
        .map((l) => `<div class="line"><div class="src">${srcHtml(l.segments)}</div><div class="typed"></div></div>`)
        .join("");
    }
    linesEl.querySelectorAll<HTMLDivElement>(".line").forEach((row, k) => {
      const idx = start + k;
      const typedEl = row.querySelector<HTMLDivElement>(".typed")!;
      row.classList.toggle("current", idx === session.lineIdx);
      row.classList.toggle("done", idx < session.lineIdx);
      if (idx < session.lineIdx) {
        const h = session.history[idx]!;
        typedEl.innerHTML = typedHtml(h.typed, h.states, null);
      } else if (idx === session.lineIdx) {
        if (ime) {
          if (imeInput.parentElement !== typedEl) {
            typedEl.innerHTML = `<span class="committed"></span>`;
            typedEl.append(imeInput);
            imeInput.focus();
          }
          typedEl.querySelector(".committed")!.innerHTML = typedHtml(session.input.committed, snap.states, null);
        } else {
          typedEl.innerHTML = typedHtml(session.input.committed, snap.states, session.input.pending);
        }
      } else {
        typedEl.innerHTML = "";
      }
    });
  }

  /** 상태를 바꾸고, 이번에 끝났으면 결과 처리를 시작한다. 쪽이 넘어갔으면 쪽 결과를 보여 준다. */
  function apply(next: Session) {
    const wasRunning = session.finishedAt === null;
    const prevLine = session.lineIdx;
    session = next;
    if (
      perPageResult && session.finishedAt === null && session.lineIdx !== prevLine &&
      session.lineIdx % per === 0 && pageResultShownFor !== session.lineIdx
    ) {
      pageResultShownFor = session.lineIdx;
      session = dispatch(session, { type: "pause" }, performance.now());
      const snap = snapshot(session, performance.now());
      overlay.hidden = false;
      overlay.innerHTML = `
        <div class="result page-result" data-testid="page-result" role="dialog" aria-label="쪽 결과">
          <h2>${snap.page - 1}쪽 끝</h2>
          <dl>
            <dt>타/분</dt><dd>${Math.round(snap.kpm)}</dd>
            <dt>정확도</dt><dd>${snap.accuracy.toFixed(1)}%</dd>
            <dt>경과 시간</dt><dd>${fmtTime(snap.elapsedMs)}</dd>
          </dl>
          <p>아무 키나 누르면 이어서 칩니다 (시간은 멈춰 있습니다)</p>
          <p class="result-actions">
            <button type="button" data-act="resume">▶ 이어서 치기</button>
            <button type="button" data-act="abort" title="Esc">■ 그만두기 <kbd>Esc</kbd></button>
          </p>
        </div>`;
    }
    render();
    if (wasRunning && session.finishedAt !== null) void onFinished();
  }

  const goList = () => {
    location.hash = "#/"; // 서재는 마지막에 보던 폴더를 기억한다
  };
  /** 나가기(Esc·나가기 버튼): 시작 전·끝난 뒤면 서재로, 치는 중이면 그만두고(기록 저장) 결과를 보인다 */
  function leave() {
    if (session.startedAt === null || session.finishedAt !== null) goList();
    else apply(dispatch(session, { type: "abort" }, performance.now()));
  }
  const restart = () => window.dispatchEvent(new HashChangeEvent("hashchange")); // 같은 글을 처음부터 다시
  /** 쪽 결과를 닫고 이어서 친다 */
  function resume() {
    session = dispatch(session, { type: "resume" }, performance.now());
    overlay.hidden = true;
    overlay.innerHTML = "";
    render();
    if (ime) imeInput.focus();
  }
  const exitBtn = $<HTMLButtonElement>(".exit-btn");
  exitBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    (e.currentTarget as HTMLButtonElement).blur();
    if (ime) imeInput.blur();
    leave();
  });
  overlay.addEventListener("click", (e) => {
    const act = (e.target as Element).closest<HTMLElement>("[data-act]")?.dataset.act;
    if (act === "list") goList();
    else if (act === "retry") restart();
    else if (act === "resume") resume();
    else if (act === "abort") leave();
  });

  function onKey(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // 옆 패널 안 키(사전 찾기 칸 입력 등)는 패널 몫이다
    if (side.isOpen() && side.el.contains(e.target as Node)) return;
    // 가나 입력표 열기·닫기: Tab(또는 F1. Mac은 fn+F1). 연습 상태(시간 포함)는 건드리지 않는다.
    // IME 조합 중의 Tab은 IME 몫이라 열지 않는다.
    if (e.key === "F1" || (e.key === "Tab" && !e.shiftKey && !e.isComposing && !composing)) {
      e.preventDefault();
      side.toggleKana();
      return;
    }
    const warn = $<HTMLElement>(".ime-warn");
    if (ime && (e.isComposing || composing || e.keyCode === 229)) return; // 조합 중 키는 IME에 맡긴다
    if (!ime && (e.isComposing || e.key === "Process")) {
      warn.hidden = false;
      e.preventDefault();
      return;
    }
    warn.hidden = true;
    const now = performance.now();
    if (session.pausedAt !== null && session.finishedAt === null && e.key !== "Escape") {
      // 쪽 결과를 닫고 이어서 친다. 이 키는 입력으로 쓰지 않는다.
      e.preventDefault();
      resume();
      return;
    }
    if (session.finishedAt !== null) {
      if (e.key === "Enter" || e.key === "Escape") {
        e.preventDefault();
        goList();
      } else if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        restart();
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      leave();
      return;
    }
    if (ime) {
      if (e.key === "Enter") {
        commitImeValue();
        apply(dispatch(session, { type: "enter" }, now));
        e.preventDefault();
      } else if (e.key === "Backspace" && imeInput.value === "") {
        apply(dispatch(session, { type: "backspace" }, now));
        e.preventDefault();
      }
      return; // 그 밖의 키는 <input>이 받는다
    }
    if (e.key === "Enter") apply(dispatch(session, { type: "enter" }, now));
    else if (e.key === "Backspace") apply(dispatch(session, { type: "backspace" }, now));
    else if (e.key.length === 1) apply(dispatch(session, { type: "key", key: e.key }, now));
    else return;
    e.preventDefault();
  }

  /** <input>에 남은 확정 글자를 세션에 넘기고 비운다. */
  function commitImeValue() {
    const v = imeInput.value;
    if (v === "") return;
    imeInput.value = "";
    apply(dispatch(session, { type: "commit", text: v }, performance.now()));
  }
  imeInput.addEventListener("compositionstart", () => {
    composing = true;
  });
  imeInput.addEventListener("compositionend", () => {
    composing = false;
    commitImeValue();
  });
  imeInput.addEventListener("input", (e) => {
    if (!(e as InputEvent).isComposing && !composing) commitImeValue();
  });
  const refocus = (e: MouseEvent) => {
    if (e.target instanceof Element && e.target.closest("button, a, input, textarea, select")) return;
    if (ime && session.finishedAt === null && imeInput.isConnected) imeInput.focus();
  };
  root.addEventListener("click", refocus);

  // 시작 전: 원문 단어를 누르면 사전(T14). 단어 경계는 T10 단어 색인이 정한다.
  linesEl.addEventListener("click", async (e) => {
    if (session.startedAt !== null) return;
    const segEl = (e.target as Element).closest<HTMLElement>("[data-s]");
    const row = segEl?.closest(".line");
    if (!segEl || !row) return;
    const k = [...linesEl.querySelectorAll(".line")].indexOf(row);
    const snap = snapshot(session, performance.now());
    const displayIdx = (snap.page - 1) * per + k;
    const d = layout.lines[displayIdx];
    if (!d) return;
    const seg = d.segments[Number(segEl.dataset.s)];
    const line = startLine + d.source;
    const lineSegs = text.lines[line]?.segments ?? [];
    const segIdx = seg ? lineSegs.indexOf(seg) : -1;
    if (segIdx < 0) return;
    const offset = lineSegs.slice(0, segIdx).reduce((n, s) => n + [...s.surface].length, 0);
    const context = { textId: id, line, text: lineText(line) };
    try {
      const r = await fetch(`/api/words/at?id=${encodeURIComponent(id)}&line=${line}&offset=${offset}`);
      const j = (await r.json()) as { word: { basic?: string; reading?: string; surface?: string } | null };
      if (session.startedAt !== null) return; // 기다리는 사이 시작했다
      const w = j.word;
      side.open(w?.basic || w?.surface || seg!.surface, context, w?.reading ?? null);
    } catch {
      side.open(seg!.surface, context, null);
    }
  });

  const timer = setInterval(() => {
    if (session.finishedAt !== null) return;
    const next = dispatch(session, { type: "tick" }, performance.now());
    if (next.finishedAt !== null) apply(next);
    else renderStatus(performance.now());
  }, 200);

  window.addEventListener("keydown", onKey);
  render();
  return () => {
    clearInterval(timer);
    window.removeEventListener("keydown", onKey);
    root.removeEventListener("click", refocus);
    if (ime) {
      imeInput.blur();
      imeInput.value = "";
    }
    side.el.remove();
  };
}
