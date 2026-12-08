/**
 * 입력 줄 그리기 (docs/05 §7). 연습 화면(practice.ts)과 학습 화면(views/study.ts)이 쓴다.
 * 글자 상태: 0 미입력, 1 맞음(.s1), 2 틀림(.s2). pending이 null이면 캐럿을 그리지 않는다(끝난 줄).
 */
import { esc } from "./dom.ts";

export function typedHtml(typed: readonly string[], states: readonly number[], pending: string | null): string {
  let html = typed.map((ch, i) => `<span class="s${states[i] ?? 2}">${esc(ch)}</span>`).join("");
  if (pending !== null) {
    if (pending !== "") {
      const ok = (states[typed.length] ?? 2) !== 2;
      html += `<span class="pending ${ok ? "ok" : "bad"}">${esc(pending)}</span>`;
    }
    html += `<span class="caret"></span>`;
  }
  return html;
}
