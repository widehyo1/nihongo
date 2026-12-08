/** 해시 라우터: #/ 목록, #/practice/<id>?mode=free|test 연습. */
import "./style.css";
import { esc } from "./dom.ts";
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
