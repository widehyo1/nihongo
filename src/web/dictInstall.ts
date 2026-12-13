/**
 * 사전 내려받기 버튼 (POST /api/dict/install, 진행은 GET /api/dict/install).
 * 사전이 없다는 안내가 나오는 곳(사전 패널, 한자·학습 화면)과 설정 화면에 같은 것을 단다.
 * 명령어(npm run import:dict)를 치지 않고 앱 안에서 받게 하려는 것이다.
 */
import { dictApi } from "./dict-api.ts";
import { esc } from "./dom.ts";

export type InstallState = { state: "idle" | "running" | "done" | "error"; step: string; received: number; total: number; error?: string };

const mb = (n: number) => `${Math.round(n / 1048576)}MB`;

/** host 안의 [data-dict-install] 자리에 버튼을 단다. 자리가 없으면 아무것도 하지 않는다. 돌려주는 함수로 정리한다 */
export function mountDictInstall(host: ParentNode, onDone: () => void, opts: { label?: string } = {}): () => void {
  const box = host.querySelector<HTMLElement>("[data-dict-install]");
  if (!box) return () => {};
  const label = opts.label ?? "사전 내려받기";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let alive = true;

  const idle = (error?: string) => {
    box.innerHTML = `
      ${error ? `<p class="error">${esc(error)}</p>` : ""}
      <button type="button" class="dict-install-btn">${esc(error ? "다시 시도" : label)}</button>
      <small>일일·일한·일영 사전을 인터넷에서 받습니다. 1분쯤 걸리고, 디스크를 약 70MB 씁니다.</small>`;
    box.querySelector("button")!.addEventListener("click", start);
  };
  const running = (s: InstallState) => {
    const pct = s.total > 0 ? Math.min(100, Math.floor((s.received / s.total) * 100)) : null;
    const amount = pct !== null ? ` ${pct}% <small>(${mb(s.received)} / ${mb(s.total)})</small>` : s.received > 0 ? ` <small>${mb(s.received)}</small>` : "";
    box.innerHTML = `
      <p class="dict-install-step" role="status">${esc(s.step || "준비 중")}${amount}</p>
      <progress ${pct !== null ? `value="${pct}" max="100"` : ""}></progress>
      <small>다른 화면으로 가도 계속 받습니다. 앱 창은 닫지 마세요.</small>`;
  };
  const apply = (s: InstallState, wasRunning: boolean) => {
    if (!alive) return;
    if (s.state === "running") {
      running(s);
      timer = setTimeout(poll, 1000);
    } else if (s.state === "done" && wasRunning) {
      box.innerHTML = `<p class="dict-install-step" role="status">사전을 설치했습니다.</p>`;
      onDone();
    } else idle(s.state === "error" ? s.error : undefined);
  };
  const call = async (method: "GET" | "POST"): Promise<InstallState> => {
    const res = await fetch("/api/dict/install", { method });
    if (!res.ok) throw new Error(`사전 내려받기 요청 실패 (${res.status})`);
    return (await res.json()) as InstallState;
  };
  async function poll() {
    try {
      apply(await call("GET"), true);
    } catch (e) {
      if (alive) idle((e as Error).message);
    }
  }
  async function start() {
    try {
      apply(await call("POST"), true);
    } catch (e) {
      idle((e as Error).message);
    }
  }

  idle();
  // 다른 화면에서 이미 받는 중이면 이어서 보여 준다
  call("GET").then((s) => { if (s.state === "running") apply(s, true); }).catch(() => {});
  return () => {
    alive = false;
    clearTimeout(timer);
  };
}

/** 버튼 자리 */
export const DICT_INSTALL_SLOT = `<div class="dict-install" data-dict-install></div>`;

/**
 * 상용한자 파일 선택 버튼 (POST /api/dict/kanji/import).
 * OS 파일 탐색기(Windows 탐색기·Finder)에서 zip/xlsx를 골라 바로 dict.sqlite에 넣는다.
 */
export function mountKanjiImport(host: ParentNode, onDone: (count: number) => void, opts: { label?: string } = {}): () => void {
  const box = host.querySelector<HTMLElement>("[data-kanji-import]");
  if (!box) return () => {};
  const label = opts.label ?? "상용한자 파일 선택…";
  let alive = true;

  const render = (state: { busy?: boolean; message?: string; error?: string } = {}) => {
    box.innerHTML = `
      ${state.error ? `<p class="error">${esc(state.error)}</p>` : ""}
      ${state.message ? `<p class="dict-install-step" role="status">${esc(state.message)}</p>` : ""}
      <input type="file" accept=".zip,.xlsx" hidden>
      <button type="button" class="kanji-import-btn"${state.busy ? " disabled" : ""}>${esc(state.busy ? "가져오는 중…" : label)}</button>
      <small>일본상용한자 2136자 .zip 또는 .xlsx 파일을 파일 탐색기에서 고릅니다.</small>`;
    const input = box.querySelector<HTMLInputElement>('input[type="file"]')!;
    const btn = box.querySelector<HTMLButtonElement>("button")!;
    btn.addEventListener("click", () => input.click());
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return;
      render({ busy: true, message: `${file.name} 가져오는 중…` });
      try {
        const res = await dictApi.importKanji(file);
        if (!alive) return;
        render({ message: `상용한자 ${res.count}자를 가져왔습니다.` });
        onDone(res.count);
      } catch (e) {
        if (!alive) return;
        render({ error: e instanceof Error ? e.message : "상용한자 파일을 가져오지 못했습니다" });
      }
    });
  };

  render();
  return () => {
    alive = false;
  };
}

/** 상용한자 파일 선택 자리 */
export const KANJI_IMPORT_SLOT = `<div class="dict-install" data-kanji-import></div>`;
