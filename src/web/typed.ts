/**
 * 입력 줄 그리기 (docs/05 §7). 연습 화면(practice.ts)의 typedHtml과 같은 모양이다.
 * 학습 화면이 같이 쓰려고 떼어 냈다. practice.ts는 아직 자기 사본을 쓴다(통합 단계에서 이리로 옮길 수 있다).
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
