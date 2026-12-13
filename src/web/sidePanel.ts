/**
 * 옆 패널: 가나 입력표와 사전을 한 패널의 탭으로 (docs/06 §3, §4.4, T14).
 * 오른쪽에 겹쳐 열려 본문 폭(줄 나누기)을 바꾸지 않는다.
 * DictPanel과 같은 open/close/isOpen을 가지므로 사전 패널을 쓰던 곳에 그대로 넣을 수 있다.
 * 사전 탭을 막아야 하는 때(연습 중, 06 §9-1)는 setDictAllowed(false)로 막는다.
 */
import "./sidePanel.css";
import { type DictContext, type DictOpenOptions, type DictPanel, createDictPanel } from "./dictPanel.ts";
import { KANA_URL } from "./kana.ts";

export type SideTab = "kana" | "dict";

export type SidePanel = DictPanel & {
  /** 가나 입력표 열기·닫기. 사전 탭이 보이고 있으면 가나 입력표 탭으로 바꾼다 */
  toggleKana(): void;
  showTab(tab: SideTab): void;
  tab(): SideTab;
  /** 사전 탭을 쓸 수 있는지. 막으면 사전 탭이 열려 있을 때 패널을 닫는다 */
  setDictAllowed(allowed: boolean, reason?: string): void;
};

/** onClose: 패널을 닫았을 때, 그리고 입력표의 쪽을 넘겼을 때 부른다(초점을 치던 자리로 돌리는 데 쓴다) */
export function createSidePanel(onClose: () => void = () => {}): SidePanel {
  const el = document.createElement("aside");
  el.className = "side-panel";
  el.hidden = true;
  el.setAttribute("aria-label", "옆 패널");
  el.innerHTML = `
    <header class="side-tabs" role="tablist">
      <button type="button" role="tab" data-side-tab="kana" aria-selected="false">あ 가나 입력표 <kbd>Tab</kbd></button>
      <button type="button" role="tab" data-side-tab="dict" aria-selected="false">사전</button>
      <button type="button" class="side-close" aria-label="닫기">×</button>
    </header>
    <section class="side-kana" hidden></section>`;
  const kanaBox = el.querySelector<HTMLElement>(".side-kana")!;
  const kanaBtn = el.querySelector<HTMLButtonElement>('[data-side-tab="kana"]')!;
  const dictBtn = el.querySelector<HTMLButtonElement>('[data-side-tab="dict"]')!;

  let current: SideTab = "kana";
  let dictAllowed = true;
  let dictUsed = false; // 사전을 한 번이라도 열었는지(빈 사전 탭을 보이지 않으려고)

  const close = () => {
    if (el.hidden) return;
    el.hidden = true;
    onClose();
  };
  // 사전 쪽 × 와 Esc는 옆 패널 전체를 닫는다
  const dict = createDictPanel(close);
  dict.el.classList.add("embedded");
  el.append(dict.el);

  function loadKana() {
    if (kanaBox.querySelector("iframe")) return;
    const f = document.createElement("iframe");
    f.className = "kana-frame";
    f.src = KANA_URL;
    f.title = "가나 입력표";
    // 입력표 안을 눌러 초점이 넘어가도 Tab·F1·Esc로 닫을 수 있게
    f.addEventListener("load", () => {
      f.contentWindow?.addEventListener("keydown", (e) => {
        if (e.key === "F1" || e.key === "Tab" || e.key === "Escape") {
          e.preventDefault();
          close();
        }
      });
      // 쪽 이동 버튼(1 가나 입력표 · 2 특수 입력)을 눌러도 치던 자리로 초점을 돌려 입력이 이어지게 한다
      f.contentDocument?.querySelector(".pager")?.addEventListener("click", () => {
        f.blur();
        window.focus();
        onClose();
      });
    });
    kanaBox.append(f);
  }

  function showTab(tab: SideTab) {
    if (tab === "dict" && !dictAllowed) return;
    current = tab;
    el.hidden = false;
    kanaBtn.setAttribute("aria-selected", String(tab === "kana"));
    dictBtn.setAttribute("aria-selected", String(tab === "dict"));
    kanaBox.hidden = tab !== "kana";
    if (tab === "kana") {
      loadKana();
      dict.el.hidden = true;
    } else {
      dict.el.hidden = false;
      if (!dictUsed) dict.open("", undefined, null); // 빈 검색 칸
      dictUsed = true;
    }
  }

  kanaBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    showTab("kana");
  });
  dictBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    showTab("dict");
  });
  el.querySelector(".side-close")!.addEventListener("click", (e) => {
    e.stopPropagation();
    close();
  });

  return {
    el,
    open(word: string, context?: DictContext, reading?: string | null, opts?: DictOpenOptions) {
      if (!dictAllowed) return;
      dictUsed = true;
      showTab("dict");
      dict.open(word, context, reading, opts);
    },
    close,
    isOpen: () => !el.hidden,
    toggleKana() {
      if (!el.hidden && current === "kana") close();
      else showTab("kana");
    },
    showTab,
    tab: () => current,
    setDictAllowed(allowed: boolean, reason = "연습 중에는 사전을 열지 않습니다") {
      dictAllowed = allowed;
      dictBtn.disabled = !allowed;
      dictBtn.title = allowed ? "" : reason;
      if (!allowed && !el.hidden && current === "dict") close();
    },
  };
}
