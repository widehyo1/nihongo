/**
 * 학습 화면 #/study?deck=<덱> (docs/05 §3, §4, docs/06 §4.5, T18).
 * 한 번에 20문제. 위는 문제, 아래는 연습 화면 입력 줄과 같은 모양의 입력 칸.
 *   read    로마자로 읽기를 친다(기존 판정 엔진 createSession + buildTarget)
 *   write   IME로 표기를 쳐서 확정 글자를 비교한다(buildTargetIme)
 *   meaning·hunum  네 지문 중 숫자 키 1–4로 고른다
 * 답마다 POST /api/study/review. '늦음'은 최소 타수 대비 kpm이 평소의 절반 아래일 때(05 §4).
 * 걸린 시간은 문제를 보여 준 때부터 답을 낸 때까지다(생각한 시간도 '오래 걸림'에 든다).
 */
import "./study.css";
import type { Question } from "../../core/quiz.ts";
import { type Session, createSession, dispatch, snapshot } from "../../core/session.ts";
import { type ReviewResult, gradeAnswer } from "../../core/srs.ts";
import { buildTarget, buildTargetIme } from "../../core/text.ts";
import { flush } from "../../core/romaji.ts";
import { api } from "../api.ts";
import { DICT_INSTALL_SLOT, mountDictInstall } from "../dictInstall.ts";
import { esc } from "../dom.ts";
import { type StudyNext, studyApi } from "../study-api.ts";
import { typedHtml } from "../typed.ts";

const PER_ROUND = 20;

const KIND_LABEL: Record<Question["kind"], string> = {
  read: "읽기 — 로마자로 치세요",
  write: "표기 — IME로 변환해 치세요",
  meaning: "뜻 고르기 — 1–4",
  hunum: "훈음 고르기 — 1–4",
};

const RESULT_LABEL: Record<ReviewResult, string> = { 0: "틀림", 1: "늦음", 2: "맞음" };

/** 덱 이름 → 화면 문구 */
export function deckLabel(spec: string): string {
  const i = spec.indexOf(":");
  const name = i < 0 ? spec : spec.slice(0, i);
  const arg = i < 0 ? "" : spec.slice(i + 1);
  switch (name) {
    case "due": return "복습";
    case "missed": return "틀린 것";
    case "vocab": return "단어장";
    case "text": return `글 예습: ${arg.replace(/\.txt$/, "")}`;
    case "kanken": return `한검 ${arg.replace(/^2\.5$/, "준2")}급`;
    case "grade": return arg === "7" ? "중학교 한자" : `${arg}학년 한자`;
    case "tag": return arg === "reading-weak" ? "독음 취약" : `태그: ${arg}`;
    default: return spec;
  }
}

const deckHref = (spec: string) => `#/study?deck=${encodeURIComponent(spec)}`;
const KANKEN = ["10", "9", "8", "7", "6", "5", "4", "3", "준2", "2"];
const GRADES = ["1", "2", "3", "4", "5", "6", "7"];

function deckNav(cur: string): string {
  const link = (spec: string) =>
    `<a href="${deckHref(spec)}"${spec === cur ? ` aria-current="page"` : ""}>${esc(deckLabel(spec))}</a>`;
  const opts = (vals: string[], prefix: string, label: (v: string) => string) =>
    vals.map((v) => `<option value="${prefix}:${v}"${cur === `${prefix}:${v}` ? " selected" : ""}>${esc(label(v))}</option>`).join("");
  return `<nav class="decks" aria-label="덱">
      ${["due", "missed", "vocab", "tag:reading-weak"].map(link).join("")}
      <select class="deck-pick" aria-label="한검 급수 덱"><option value="">한검 급수…</option>${opts(KANKEN, "kanken", (v) => `${v}급`)}</select>
      <select class="deck-pick" aria-label="학년 덱"><option value="">학년…</option>${opts(GRADES, "grade", (v) => (v === "7" ? "중학교" : `${v}학년`))}</select>
    </nav>`;
}

type Answered = { q: Question; result: ReviewResult; typed: string; ms: number };

export async function show(root: HTMLElement, query: URLSearchParams, _rest = ""): Promise<() => void> {
  const deck = query.get("deck") || "due";
  root.innerHTML = `<section class="study"><p>문제를 불러오는 중…</p></section>`;
  const [config, next] = await Promise.all([api.config(), studyApi.next(deck, PER_ROUND)]);
  return runRound(root, deck, config.punctMap, next);
}

function runRound(root: HTMLElement, deck: string, punct: Record<string, string>, data: StudyNext): () => void {
  const qs = data.questions;
  root.innerHTML = `
    <section class="study" data-deck="${esc(deck)}">
      <header>
        <h1>학습 <small>${esc(deckLabel(deck))}</small></h1>
        <span class="progress" data-testid="study-progress"></span>
        <span class="tally"></span>
      </header>
      ${deckNav(deck)}
      <div class="ime-warn" hidden>IME가 켜져 있습니다. 읽기 문제는 로마자로 칩니다. IME를 끄세요.</div>
      <div class="study-body"></div>
      <footer class="keys"></footer>
    </section>`;
  const $ = <T extends Element>(sel: string) => root.querySelector<T>(sel)!;
  const body = $<HTMLDivElement>(".study-body");
  const keysEl = $<HTMLElement>(".keys");
  root.querySelectorAll<HTMLSelectElement>(".deck-pick").forEach((s) =>
    s.addEventListener("change", () => {
      if (s.value) location.hash = deckHref(s.value);
    }),
  );

  if (qs.length === 0) {
    body.innerHTML = `<div class="study-empty">
        <p>${data.dict || !data.hint ? "지금 풀 문제가 없습니다." : "사전이 없어 이 덱을 만들 수 없습니다."}</p>
        ${data.hint ? DICT_INSTALL_SLOT : ""}
        ${data.skipped > 0 ? `<p><small>사전에 뜻·훈음이 없어 ${data.skipped}장을 뺐습니다.</small></p>` : ""}
        <p><a href="#/">서재로</a> · <a href="#/kanji">한자</a> · <a href="#/vocab">단어장</a></p>
      </div>`;
    keysEl.textContent = "";
    return mountDictInstall(body, () => location.reload());
  }

  let idx = 0;
  let phase: "ask" | "shown" | "done" = "ask";
  let shownAt = 0;
  let hinted = false;
  let session: Session | null = null;
  let chosen: number | null = null;
  const answered: Answered[] = [];
  const saveErrors: string[] = [];

  // IME 입력 칸(write 문제). 조합은 브라우저가 그린다.
  const imeInput = document.createElement("input");
  imeInput.className = "ime-input";
  imeInput.lang = "ja";
  imeInput.autocomplete = "off";
  imeInput.spellcheck = false;
  imeInput.setAttribute("aria-label", "입력");
  let composing = false;

  const cur = () => qs[idx]!;
  const isTyping = (q: Question) => q.kind === "read" || q.kind === "write";

  function renderTally() {
    $<HTMLElement>(".progress").textContent = `${Math.min(idx + 1, qs.length)} / ${qs.length}`;
    const c = [0, 0, 0];
    for (const a of answered) c[a.result]!++;
    $<HTMLElement>(".tally").innerHTML =
      `<b class="r2">맞음 ${c[2]}</b> <b class="r1">늦음 ${c[1]}</b> <b class="r0">틀림 ${c[0]}</b>`;
  }

  const hintsHtml = (q: Question) =>
    q.kanji.length === 0
      ? ""
      : `<ul class="hunum-hints">${q.kanji.map((k) => `<li><b>${esc(k.char)}</b> ${esc(k.hunum)}</li>`).join("")}</ul>`;

  /** 문제 하나를 보여 준다 */
  function ask() {
    const q = cur();
    phase = "ask";
    hinted = false;
    chosen = null;
    session = null;
    renderTally();
    const showHints = q.kind === "write"; // read는 틀린 뒤·힌트에서만(05 §3.1)
    const front = `
      <div class="q-kind">${esc(KIND_LABEL[q.kind])}${q.stored ? "" : ` <span class="new-badge">새 카드</span>`}</div>
      <div class="prompt" lang="ja" data-testid="study-prompt">${esc(q.prompt)}</div>
      ${q.sub ? `<div class="sub" ${q.kind === "meaning" ? `lang="ja"` : ""}>${esc(q.sub)}</div>` : ""}
      <div class="hints"${showHints ? "" : " hidden"}>${hintsHtml(q)}</div>`;
    if (isTyping(q)) {
      body.innerHTML = `${front}<div class="line current"><div class="typed" data-testid="study-typed"></div></div><div class="feedback" role="status"></div>`;
      const ime = q.kind === "write";
      const target = ime
        ? buildTargetIme([{ surface: q.answer, reading: q.prompt, ruby: true }], punct)
        : buildTarget([{ surface: q.prompt, reading: q.answer, ruby: true }]);
      session = createSession([target], { linesPerPage: 1, mode: "free", testMs: 0, punct, inputMode: ime ? "ime" : "romaji", enterOnly: true });
      keysEl.innerHTML = `Enter 답하기 · Backspace 지우기${q.kind === "read" ? " · Tab 훈음 힌트(늦음으로 셈)" : ""} · Esc 그만두기`;
    } else {
      body.innerHTML = `${front}
        <ol class="choices">${(q.choices ?? []).map((c, i) => `<li><button type="button" data-i="${i}"><kbd>${i + 1}</kbd> <span>${esc(c)}</span></button></li>`).join("")}</ol>
        <div class="feedback" role="status"></div>`;
      body.querySelectorAll<HTMLButtonElement>(".choices button").forEach((b) =>
        b.addEventListener("click", () => {
          if (phase === "ask") choose(Number(b.dataset.i));
        }),
      );
      keysEl.innerHTML = `1–4 고르기 · Esc 그만두기`;
    }
    renderInput();
    shownAt = performance.now();
  }

  function renderInput() {
    const q = cur();
    if (!session || !isTyping(q)) return;
    const typedEl = body.querySelector<HTMLDivElement>(".typed");
    if (!typedEl) return;
    const snap = snapshot(session, performance.now());
    if (q.kind === "write") {
      if (phase === "ask") {
        if (imeInput.parentElement !== typedEl) {
          typedEl.innerHTML = `<span class="committed"></span>`;
          typedEl.append(imeInput);
          imeInput.value = "";
          imeInput.focus();
        }
        typedEl.querySelector(".committed")!.innerHTML = typedHtml(session.input.committed, snap.states, null);
      } else {
        typedEl.innerHTML = typedHtml(session.input.committed, snap.states, null);
      }
    } else {
      typedEl.innerHTML = typedHtml(session.input.committed, snap.states, phase === "ask" ? session.input.pending : null);
    }
  }

  /** 입력이 정답과 꼭 맞으면(조합 중 없음) 바로 답한다 */
  function maybeAutoSubmit() {
    if (!session || session.input.pending !== "") return;
    const units = session.lines[0]!.units;
    const c = session.input.committed;
    if (c.length === units.length && c.every((u, i) => u === units[i])) submitTyped();
  }

  function submitTyped() {
    if (!session || phase !== "ask") return;
    const q = cur();
    const ms = performance.now() - shownAt;
    const input = q.kind === "write" ? session.input : flush(session.input);
    session = { ...session, input };
    const units = session.lines[0]!.units;
    const correct = input.committed.length === units.length && input.committed.every((u, i) => u === units[i]);
    const strokes = session.strokes[0]!.reduce((a, b) => a + b, 0);
    const usual = q.kind === "write" ? data.usualKpm.ime : data.usualKpm.romaji;
    const result = gradeAnswer({ correct, hinted, strokes, ms, usualKpm: usual });
    finishQuestion(result, input.committed.join(""), ms);
  }

  function choose(i: number) {
    const q = cur();
    if (!q.choices || i < 0 || i >= q.choices.length) return;
    chosen = i;
    const ms = performance.now() - shownAt;
    const result = gradeAnswer({ correct: i === q.answerIndex, strokes: 0, ms, usualKpm: 0 });
    finishQuestion(result, String(i + 1), ms);
  }

  /** 판정을 보여 주고 기록을 보낸다 */
  function finishQuestion(result: ReviewResult, typed: string, ms: number) {
    const q = cur();
    phase = "shown";
    answered.push({ q, result, typed, ms });
    renderTally();
    renderInput();
    if (q.choices) {
      body.querySelectorAll<HTMLButtonElement>(".choices button").forEach((b, i) => {
        b.disabled = true;
        b.classList.toggle("right", i === q.answerIndex);
        b.classList.toggle("wrong", i === chosen && i !== q.answerIndex);
      });
    }
    // 틀리면 훈음 힌트를 보인다(05 §3.1). hunum은 음·훈도.
    const hints = body.querySelector<HTMLElement>(".hints")!;
    hints.hidden = false;
    if (q.kind === "hunum") {
      const k = q.kanji[0];
      hints.innerHTML = k ? `<p lang="ja">音 ${esc(k.on.join("、") || "—")} · 訓 ${esc(k.kun.join("、") || "—")}</p>` : "";
    } else if (result === 0 || hinted) {
      hints.innerHTML = hintsHtml(q);
    }
    const answerText = q.kind === "hunum" ? q.answer : q.kind === "meaning" ? `${q.prompt}（${q.sub}） ${q.answer}` : `${q.prompt} → ${q.answer}`;
    const slow = result === 1 ? (hinted ? " (힌트를 봄)" : " (오래 걸림)") : "";
    body.querySelector<HTMLElement>(".feedback")!.innerHTML =
      `<p class="verdict r${result}" data-result="${result}">${RESULT_LABEL[result]}${slow}</p>` +
      `<p class="answer" lang="ja">${esc(answerText)}</p>` +
      `<p class="next-hint"><small>Enter 또는 Space 다음 문제</small></p>`;
    keysEl.innerHTML = `Enter·Space 다음 · Esc 그만두기`;
    void studyApi
      .review({ key: q.key, result, ms: Math.round(ms), typed, ...(q.tags?.length ? { tags: q.tags } : {}) })
      .catch((e: Error) => {
        saveErrors.push(`${q.prompt}: ${e.message}`);
        body.querySelector<HTMLElement>(".feedback")?.insertAdjacentHTML("beforeend", `<p class="error">저장 실패: ${esc(e.message)}</p>`);
      });
  }

  function nextQuestion() {
    idx++;
    if (idx >= qs.length) showSummary();
    else ask();
  }

  function showSummary() {
    phase = "done";
    renderTally();
    $<HTMLElement>(".progress").textContent = `${answered.length} / ${qs.length}`;
    const c = [0, 0, 0];
    for (const a of answered) c[a.result]!++;
    const wrong = answered.filter((a) => a.result === 0);
    const line = (a: Answered) =>
      a.q.kind === "hunum" ? `${a.q.prompt} ${a.q.answer}` : a.q.kind === "meaning" ? `${a.q.prompt} ${a.q.answer}` : `${a.q.prompt} → ${a.q.answer}`;
    body.innerHTML = `
      <div class="result study-result" data-testid="study-result">
        <h2>${esc(deckLabel(deck))} — ${answered.length}문제</h2>
        <dl>
          <dt>맞음</dt><dd>${c[2]}</dd>
          <dt>늦음</dt><dd>${c[1]}</dd>
          <dt>틀림</dt><dd>${c[0]}</dd>
        </dl>
        ${wrong.length ? `<h3>틀린 것</h3><ul class="wrong-list" lang="ja">${wrong.map((a) => `<li>${esc(line(a))}</li>`).join("")}</ul>` : ""}
        ${saveErrors.length ? `<p class="error">저장하지 못한 답 ${saveErrors.length}개</p>` : ""}
        <p class="actions">
          <a href="${deckHref(deck)}" class="again">이 덱 다시 <kbd>R</kbd></a>
          ${deck !== "due" ? `<a href="${deckHref("due")}">복습</a>` : ""}
          ${deck !== "missed" && wrong.length ? `<a href="${deckHref("missed")}">틀린 것</a>` : ""}
          <a href="#/">서재로</a>
        </p>
      </div>`;
    keysEl.innerHTML = `R 다시 · Esc 서재로`;
  }

  function onKey(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target instanceof HTMLSelectElement) return;
    if (phase === "done") {
      if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        window.dispatchEvent(new HashChangeEvent("hashchange"));
      } else if (e.key === "Escape") {
        e.preventDefault();
        location.hash = "#/";
      }
      return;
    }
    if (e.key === "Escape") {
      if (composing || e.isComposing) return;
      e.preventDefault();
      if (answered.length === 0) location.hash = "#/";
      else showSummary();
      return;
    }
    const q = cur();
    if (phase === "shown") {
      if ((e.key === "Enter" || e.key === " ") && !e.isComposing && !composing) {
        e.preventDefault();
        nextQuestion();
      }
      return;
    }
    // phase === "ask"
    if (!isTyping(q)) {
      if (/^[1-4]$/.test(e.key)) {
        e.preventDefault();
        choose(Number(e.key) - 1);
      }
      return;
    }
    if (q.kind === "write") {
      if (e.isComposing || composing || e.keyCode === 229) return; // 조합 중 키는 IME 몫
      if (e.key === "Enter") {
        e.preventDefault();
        commitImeValue();
        if (phase === "ask") submitTyped();
      } else if (e.key === "Backspace" && imeInput.value === "" && session) {
        e.preventDefault();
        session = dispatch(session, { type: "backspace" }, performance.now());
        renderInput();
      }
      return;
    }
    // read: 로마자
    const warn = $<HTMLElement>(".ime-warn");
    if (e.isComposing || e.key === "Process") {
      warn.hidden = false;
      e.preventDefault();
      return;
    }
    warn.hidden = true;
    if (!session) return;
    const now = performance.now();
    if (e.key === "Tab") {
      e.preventDefault();
      if (!hinted) {
        hinted = true;
        const h = body.querySelector<HTMLElement>(".hints")!;
        h.innerHTML = hintsHtml(q) || `<p>힌트가 없습니다</p>`;
        h.hidden = false;
      }
      return;
    }
    if (e.key === "Enter") submitTyped();
    else if (e.key === "Backspace") session = dispatch(session, { type: "backspace" }, now);
    else if (e.key.length === 1) session = dispatch(session, { type: "key", key: e.key }, now);
    else return;
    e.preventDefault();
    if (phase === "ask") {
      renderInput();
      maybeAutoSubmit();
    }
  }

  /** <input>에 남은 확정 글자를 세션에 넘기고 비운다 */
  function commitImeValue() {
    const v = imeInput.value;
    if (v === "" || !session || phase !== "ask") return;
    imeInput.value = "";
    session = dispatch(session, { type: "commit", text: v }, performance.now());
    renderInput();
    maybeAutoSubmit();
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
    if (e.target instanceof HTMLSelectElement || e.target instanceof HTMLAnchorElement) return;
    if (phase === "ask" && cur().kind === "write") imeInput.focus();
  };
  root.addEventListener("click", refocus);

  window.addEventListener("keydown", onKey);
  ask();
  return () => {
    window.removeEventListener("keydown", onKey);
    root.removeEventListener("click", refocus);
  };
}

