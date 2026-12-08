/** 결과 화면 (docs/02 §5.3, docs/03 M5). */
import { type Summary, topTypos } from "../core/summary.ts";
import { esc, fmtTime } from "./dom.ts";
import type { MissedWord } from "./missed.ts";

export type ResultView = {
  title: string;
  summary: Summary;
  totalLines: number;
  prevBestKpm?: number;
  saved: "saving" | "saved" | "skipped" | { error: string };
  readingHref?: string;
  /** 틀린 글자가 든 단어(T19). 누르면 사전 패널, [단어장]은 단어장에 넣기. "loading"이면 찾는 중 */
  missed?: MissedWord[] | "loading";
  /** 이미 단어장에 넣은 단어 열쇠 */
  added?: ReadonlySet<string>;
};

function missedHtml(v: ResultView): string {
  if (!v.missed) return "";
  if (v.missed === "loading") return `<h3>틀린 글자가 든 단어</h3><p><small>찾는 중…</small></p>`;
  if (!v.missed.length) return "";
  return `<h3>틀린 글자가 든 단어</h3>
    <ul class="missed-words" data-testid="missed-words">${v.missed
      .map((w, i) => {
        const done = v.added?.has(w.key);
        return `<li>
          <button type="button" class="missed-dict" data-i="${i}" lang="ja" title="사전 패널">${esc(w.word)}</button>
          <small lang="ja">${esc(w.reading)}</small>
          <button type="button" class="missed-add" data-i="${i}" ${done ? "disabled" : ""}>${done ? "넣음" : "단어장"}</button>
        </li>`;
      })
      .join("")}</ul>`;
}

export function renderResult(v: ResultView): string {
  const s = v.summary;
  const newBest = s.linesDone > 0 && (v.prevBestKpm === undefined || s.kpm > v.prevBestKpm);
  const typos = topTypos(s.typos);
  const saved =
    v.saved === "saving" ? "기록 저장 중…" :
    v.saved === "saved" ? "기록을 저장했습니다" :
    v.saved === "skipped" ? "친 줄이 없어 기록하지 않았습니다" :
    `기록 저장 실패: ${esc(v.saved.error)}`;
  return `
    <div class="result" data-testid="result" data-completed="${s.completed}" role="dialog" aria-label="결과">
      <h2>${esc(v.title)} ${s.completed ? "" : "<small>(중단)</small>"}</h2>
      ${newBest ? `<p class="best">최고 기록 갱신!</p>` : v.prevBestKpm !== undefined ? `<p><small>지금까지 최고 ${Math.round(v.prevBestKpm)}타/분</small></p>` : ""}
      <dl>
        <dt>타/분</dt><dd data-testid="kpm">${Math.round(s.kpm)}</dd>
        <dt>字/분</dt><dd>${Math.round(s.cpm)}</dd>
        <dt>정확도</dt><dd>${s.accuracy.toFixed(1)}%</dd>
        <dt>경과 시간</dt><dd>${fmtTime(s.elapsedMs)}</dd>
        <dt>친 줄</dt><dd>${s.linesDone} / ${v.totalLines}</dd>
      </dl>
      ${typos.length ? `<h3>자주 틀린 글자</h3><ol class="typos">${typos.map(([c, n], i) => `<li><small>${i + 1}</small> <b lang="ja">${esc(c)}</b> <small>${n}회</small></li>`).join("")}</ol>` : ""}
      ${missedHtml(v)}
      <p class="saved"><small>${saved}</small></p>
      <p class="result-actions">
        <button type="button" data-act="list" title="Enter 또는 Esc">← 서재로 <kbd>Enter</kbd></button>
        <button type="button" data-act="retry" title="R">↻ 다시 <kbd>R</kbd></button>
        ${v.readingHref ? `<a href="${v.readingHref}">읽기 고치기</a>` : ""}
      </p>
    </div>`;
}
