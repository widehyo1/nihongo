/** 해시 라우터: #/ 목록, #/practice/<id>?mode=free|test 연습, #/kana 가나 입력표. */
import "./style.css";
import { esc } from "./dom.ts";
import { showKana } from "./kana.ts";
import { showList } from "./list.ts";
import { showPractice } from "./practice.ts";
import { showReading } from "./reading.ts";
import { showSettings } from "./settings.ts";

const root = document.querySelector<HTMLElement>("#app")!;
let cleanup: () => void = () => {};

async function route() {
  cleanup();
  cleanup = () => {};
  const hash = location.hash || "#/";
  const m = /^#\/practice\/([^?]+)(?:\?(.*))?$/.exec(hash);
  try {
    if (m) {
      const q = new URLSearchParams(m[2] ?? "");
      const mode = q.get("mode") === "test" ? "test" : "free";
      const from = Math.max(0, Number.parseInt(q.get("from") ?? "0", 10) || 0);
      const seg = Math.max(0, Number.parseInt(q.get("seg") ?? "0", 10) || 0);
      const inputQ = q.get("input");
      const input = inputQ === "ime" || inputQ === "romaji" ? inputQ : undefined;
      cleanup = await showPractice(root, decodeURIComponent(m[1]!), mode, from, seg, input);
    } else if (/^#\/reading\//.test(hash)) {
      const r = /^#\/reading\/([^?]+)(?:\?line=(\d+))?$/.exec(hash);
      if (!r) throw new Error("잘못된 주소");
      cleanup = await showReading(root, decodeURIComponent(r[1]!), Number(r[2] ?? 0));
    } else if (hash === "#/kana") {
      cleanup = await showKana(root);
    } else if (hash === "#/settings") {
      cleanup = await showSettings(root);
    } else {
      cleanup = await showList(root);
    }
  } catch (e) {
    root.innerHTML = `<p class="error">${esc((e as Error).message)}</p><p><a href="#/">목록으로</a></p>`;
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
    if (!location.hash.startsWith("#/practice/")) {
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
