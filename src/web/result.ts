/** 결과 화면 (docs/02 §5.3, docs/03 M5). */
import { type Summary, topTypos } from "../core/summary.ts";
import { esc, fmtTime } from "./dom.ts";

export type ResultView = {
  title: string;
  summary: Summary;
  totalLines: number;
  prevBestKpm?: number;
  saved: "saving" | "saved" | "skipped" | { error: string };
  readingHref?: string;
};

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
      ${typos.length ? `<h3>자주 틀린 글자</h3><ol class="typos">${typos.map(([c, n]) => `<li><b>${esc(c)}</b> ${n}</li>`).join("")}</ol>` : ""}
      <p class="saved"><small>${saved}</small></p>
      <p>Enter 또는 Esc: 목록 · R: 다시${v.readingHref ? ` · <a href="${v.readingHref}">읽기 고치기</a>` : ""}</p>
    </div>`;
}
