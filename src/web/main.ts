/**
 * 해시 라우터: #/ 서재, #/practice/<id>?mode=free|test 연습, #/reading/<id>?line=N 읽기 고치기, #/kana 가나 입력표,
 * #/import 가져오기, #/vocab 단어장, #/kanji 한자, #/study?deck= 학습, #/settings 설정.
 */
import "./style.css";
import { api } from "./api.ts";
import { esc } from "./dom.ts";
import { showKana } from "./kana.ts";
import { showList } from "./list.ts";
import { showNewText } from "./newText.ts";
import { showPractice } from "./practice.ts";
import { showReadPractice } from "./readPractice.ts";
import { showReading } from "./reading.ts";
import { showSettings } from "./settings.ts";
import { DICT_ADD_VOCAB } from "./dictPanel.ts";
import { handleAddVocab } from "./vocab-api.ts";
import { show as showImport } from "./views/import.ts";
import { show as showKanji } from "./views/kanji.ts";
import { show as showStudy } from "./views/study.ts";
import { show as showVocab } from "./views/vocab.ts";

const root = document.querySelector<HTMLElement>("#app")!;

/** 위쪽 고정 메뉴 (docs/06 §3). 연습 화면에서는 숨긴다. */
const nav = document.createElement("nav");
nav.className = "topnav";
nav.innerHTML =
  [
    ["#/", "서재"],
    ["#/import", "가져오기"],
    ["#/vocab", "단어장"],
    ["#/kanji", "한자"],
    ["#/settings", "설정"],
  ]
    .map(([h, t]) => `<a href="${h}" data-nav="${h}">${t}</a>`)
    .join("") + `<span class="app-version" title="앱 버전"></span>`;
root.before(nav);
const versionEl = nav.querySelector<HTMLElement>(".app-version")!;
void api
  .config()
  .then((c) => {
    versionEl.textContent = `v${c.version}`;
  })
  .catch(() => {});
function updateNav(hash: string) {
  nav.hidden = hash.startsWith("#/practice/");
  const cur = "#/" + (hash.slice(2).split(/[/?]/)[0] ?? "");
  nav.querySelectorAll("a").forEach((a) => a.classList.toggle("active", a.dataset.nav === (cur === "#/" ? "#/" : cur)));
}

/** "#/name/rest?query" → 이름·나머지·쿼리 */
function splitHash(hash: string): { name: string; rest: string; query: URLSearchParams } {
  const [path, q] = hash.slice(2).split("?", 2) as [string, string | undefined];
  const [name, ...rest] = path.split("/");
  return { name: name ?? "", rest: decodeURIComponent(rest.join("/")), query: new URLSearchParams(q ?? "") };
}
let cleanup: () => void = () => {};
let routeSeq = 0;

// 어느 화면에서 연 사전 패널이든 [단어장에 넣기]를 받는다(한자 카드 등). 화면이 먼저 받았으면 handleAddVocab이 건너뛴다.
document.addEventListener(DICT_ADD_VOCAB, (e) => void handleAddVocab(e));

async function route() {
  const my = ++routeSeq;
  cleanup();
  cleanup = () => {};
  // 화면을 바꾸기 전에 활성 입력 칸(IME 포함)과 선택 영역을 먼저 풀어, 새 화면의 입력 칸으로 상태가 새지 않게 한다.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  window.getSelection()?.removeAllRanges();
  const view = document.createElement("div");
  root.replaceChildren(view);
  const hash = location.hash || "#/";
  updateNav(hash);
  const h = splitHash(hash);
  const m = /^#\/practice\/([^?]+)(?:\?(.*))?$/.exec(hash);
  try {
    let next: () => void;
    if (m) {
      const q = new URLSearchParams(m[2] ?? "");
      const mode = q.get("mode") === "test" ? "test" : "free";
      const from = Math.max(0, Number.parseInt(q.get("from") ?? "0", 10) || 0);
      const seg = Math.max(0, Number.parseInt(q.get("seg") ?? "0", 10) || 0);
      const inputQ = q.get("input");
      const input = inputQ === "ime" || inputQ === "romaji" ? inputQ : undefined;
      next = await showPractice(view, decodeURIComponent(m[1]!), mode, from, seg, input);
    } else if (/^#\/read-practice\//.test(hash)) {
      const rp = /^#\/read-practice\/([^?]+)(?:\?.*)?$/.exec(hash);
      if (!rp) throw new Error("잘못된 주소");
      next = await showReadPractice(view, decodeURIComponent(rp[1]!));
    } else if (/^#\/reading\//.test(hash)) {
      const r = /^#\/reading\/([^?]+)(?:\?line=(\d+))?$/.exec(hash);
      if (!r) throw new Error("잘못된 주소");
      next = await showReading(view, decodeURIComponent(r[1]!), Number(r[2] ?? 0));
    } else if (h.name === "new") {
      next = await showNewText(view, h.query);
    } else if (h.name === "import") {
      next = await showImport(view, h.query, h.rest);
    } else if (h.name === "vocab") {
      next = await showVocab(view, h.query, h.rest);
    } else if (h.name === "kanji") {
      next = await showKanji(view, h.query, h.rest);
    } else if (h.name === "study") {
      next = await showStudy(view, h.query, h.rest);
    } else if (hash === "#/kana") {
      next = await showKana(view);
    } else if (hash === "#/settings") {
      next = await showSettings(view);
    } else {
      next = await showList(view);
    }
    if (my !== routeSeq) {
      next();
      return;
    }
    cleanup = next;
  } catch (e) {
    if (my !== routeSeq) return;
    view.innerHTML = `<p class="error">${esc((e as Error).message)}</p><p><a href="#/">목록으로</a></p>`;
  }
}

window.addEventListener("hashchange", () => void route());
void route();

/**
 * 앱 창을 다시 앞으로 가져왔을 때 화면이 새로 빌드되었으면 새로고침한다.
 * (앱을 다시 열면 Chrome은 열린 창을 앞으로 가져올 뿐 새로고침하지 않는다.)
 * 빌드마다 바뀌는 스크립트 파일 이름으로 비교한다. 연습 중에는 새로고침하지 않고 알림만 띄운다.
 */
const scriptOf = (html: string) => /<script[^>]+type="module"[^>]+src="([^"]+)"/.exec(html)?.[1] ?? null;
const myScript = scriptOf(document.documentElement.outerHTML);
async function checkNewBuild() {
  try {
    const latest = scriptOf(await (await fetch("./", { cache: "no-store" })).text());
    if (!latest || !myScript || latest === myScript) return;
    if (!location.hash.startsWith("#/practice/") && !location.hash.startsWith("#/read-practice/")) {
      location.reload();
      return;
    }
    if (!document.querySelector(".update-note")) {
      const n = document.createElement("div");
      n.className = "update-note";
      n.innerHTML = `새 버전이 있습니다. <button type="button">새로고침</button>`;
      n.querySelector("button")!.addEventListener("click", () => location.reload());
      document.body.append(n);
    }
  } catch {
    // 서버가 잠깐 내려가 있으면 다음 기회에
  }
}
window.addEventListener("focus", () => void checkNewBuild());
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void checkNewBuild();
});
