/**
 * 가나 입력표 (public/kana-input.html).
 * - #/kana: 화면 전체로 본다.
 * - 연습 화면: 오른쪽에 겹쳐 여는 패널. 본문 폭을 바꾸지 않으므로 줄 나누기가 그대로다.
 */
export const KANA_URL = "./kana-input.html";

export async function showKana(root: HTMLElement): Promise<() => void> {
  root.innerHTML = `
    <section class="kana-page">
      <header><a href="#/">← 목록</a><h1>가나 입력표</h1></header>
      <iframe class="kana-frame" src="${KANA_URL}" title="가나 입력표"></iframe>
    </section>`;
  return () => {};
}

export type KanaPanel = { el: HTMLElement; toggle: () => void; isOpen: () => boolean };

/** 겹쳐 여는 입력표 패널. iframe은 처음 열 때 불러온다. onClose는 닫은 뒤 입력 칸에 초점을 돌려주는 데 쓴다. */
export function createKanaPanel(onClose: () => void = () => {}): KanaPanel {
  const el = document.createElement("aside");
  el.className = "kana-panel";
  el.hidden = true;
  el.setAttribute("aria-label", "가나 입력표");
  el.innerHTML = `<header><b>가나 입력표</b><small>Tab 또는 Esc로 닫기</small><button type="button" class="kana-close" aria-label="닫기">×</button></header>`;
  const close = el.querySelector<HTMLButtonElement>(".kana-close")!;
  const toggle = () => {
    if (el.hidden && !el.querySelector("iframe")) {
      const f = document.createElement("iframe");
      f.className = "kana-frame";
      f.src = KANA_URL;
      f.title = "가나 입력표";
      // 패널 안을 클릭해도 F1로 닫을 수 있게
      f.addEventListener("load", () =>
        f.contentWindow?.addEventListener("keydown", (e) => {
          if (e.key === "F1" || e.key === "Tab" || e.key === "Escape") {
            e.preventDefault();
            toggle();
          }
        }),
      );
      el.append(f);
    }
    el.hidden = !el.hidden;
    if (el.hidden) onClose();
  };
  close.addEventListener("click", (e) => {
    e.stopPropagation();
    toggle();
  });
  return { el, toggle, isOpen: () => !el.hidden };
}
