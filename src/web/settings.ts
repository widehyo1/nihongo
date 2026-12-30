/** 설정 화면 (docs/03 §4, M7). dataDir과 port는 서버를 다시 띄워야 하므로 보여 주기만 한다. */
import { type ConfigPatch, api } from "./api.ts";
import { DICT_INSTALL_SLOT, KANJI_IMPORT_SLOT, mountDictInstall, mountKanjiImport } from "./dictInstall.ts";
import { dictApi } from "./dict-api.ts";
import { esc } from "./dom.ts";

export async function showSettings(root: HTMLElement): Promise<() => void> {
  const c = await api.config();
  const punct = Object.entries(c.punctMap)
    .map(([k, v]) => `${k}=${v}`)
    .join(" ");
  const check = (name: keyof ConfigPatch, on: boolean, label: string, hint: string) => `
    <label class="row"><input type="checkbox" name="${name}" ${on ? "checked" : ""}> ${label} <small>${hint}</small></label>`;
  root.innerHTML = `
    <section class="settings">
      <header><h1>설정</h1><a href="#/">← 목록</a></header>
      <form>
        <label class="row">글 디렉터리 <input name="textsDir" value="${esc(c.textsDirRaw)}" size="40"> <small>${esc(c.textsDir)}</small></label>
        <fieldset class="row"><legend>기본 입력 방식</legend>
          <label><input type="radio" name="inputMode" value="romaji" ${c.inputMode === "romaji" ? "checked" : ""}> 로마자 직접 입력</label>
          <label><input type="radio" name="inputMode" value="ime" ${c.inputMode === "ime" ? "checked" : ""}> IME 확정 비교</label>
          <small>목록에서 고른 값이 있으면 그것이 우선한다</small>
        </fieldset>
        <label class="row">쪽당 줄 수 <input type="number" name="linesPerPage" min="1" max="20" value="${c.linesPerPage}"></label>
        <label class="row">게이지 최대 타/분 <input type="number" name="gaugeMaxKpm" min="100" max="3000" step="50" value="${c.gaugeMaxKpm}"></label>
        <label class="row">검정 시간(초) <input type="number" name="testSeconds" min="30" max="3600" step="30" value="${c.testSeconds}"></label>
        ${check("enterOnly", c.enterOnly, "Enter로만 줄 넘기기", "끄면 줄을 채운 뒤 Space로도 넘긴다(로마자 모드)")}
        ${check("autoAdvance", c.autoAdvance, "줄을 다 치면 자동으로 다음 줄", "")}
        ${check("resultPerPage", c.resultPerPage, "자유 연습에서 쪽마다 결과 보기", "보는 동안 시간은 멈춘다")}
        <label class="row">기호 대응 <input name="punctMap" value="${esc(punct)}" size="40"> <small>키=글자, 공백으로 구분 (예: -=ー ,=、)</small></label>
        <p class="row"><small>기록 위치: ${esc(c.dataDir)} (바꾸려면 설정 파일을 고치고 다시 실행)</small></p>
        <p class="row settings-version"><small>앱 버전: v${esc(c.version)}</small></p>
        <button type="submit">저장</button> <span class="msg" role="status"></span>
      </form>
      <section class="settings-dict">
        <h2>사전</h2>
        <p class="dict-state"><small>확인하는 중…</small></p>
        ${DICT_INSTALL_SLOT}
        ${KANJI_IMPORT_SLOT}
      </section>
    </section>`;
  // 사전: 있으면 항목 수, 없으면 내려받기 버튼. 받고 나면 상태를 다시 읽는다
  const dictState = root.querySelector<HTMLElement>(".dict-state")!;
  let stopInstall = () => {};
  let stopKanji = () => {};
  const showDict = async () => {
    stopInstall();
    stopKanji();
    let ready = false;
    let kanjiCount = 0;
    try {
      const st = await dictApi.status();
      ready = st.ready;
      kanjiCount = st.kanji ?? 0;
      const n = st.counts ?? {};
      dictState.innerHTML = st.ready
        ? `설치되어 있습니다 <small>일일 ${n.jawiki ?? 0} · 일한 ${n.kowiki ?? 0} · 일영 ${n.jmdict ?? 0} · 상용한자 ${kanjiCount}</small>`
        : "사전이 없습니다. 단어 뜻 보기, 단어장, 학습에 필요합니다.";
    } catch (e) {
      dictState.innerHTML = `<span class="error">${esc((e as Error).message)}</span>`;
    }
    stopInstall = mountDictInstall(root, () => void showDict(), { label: ready ? "사전 다시 받기" : "사전 내려받기" });
    stopKanji = mountKanjiImport(root, () => void showDict(), {
      label: kanjiCount > 0 ? "상용한자 파일 다시 가져오기…" : "상용한자 파일 선택…",
    });
  };
  void showDict();
  const form = root.querySelector("form")!;
  const msg = root.querySelector<HTMLElement>(".msg")!;
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const punctMap: Record<string, string> = {};
    for (const pair of String(f.get("punctMap") ?? "").split(/\s+/).filter(Boolean)) {
      const i = pair.indexOf("=");
      if (i > 0) punctMap[pair.slice(0, i)] = pair.slice(i + 1);
    }
    const patch: ConfigPatch = {
      textsDir: String(f.get("textsDir") ?? ""),
      inputMode: f.get("inputMode") === "ime" ? "ime" : "romaji",
      linesPerPage: Number(f.get("linesPerPage")),
      gaugeMaxKpm: Number(f.get("gaugeMaxKpm")),
      testSeconds: Number(f.get("testSeconds")),
      enterOnly: f.has("enterOnly"),
      autoAdvance: f.has("autoAdvance"),
      resultPerPage: f.has("resultPerPage"),
      punctMap,
    };
    try {
      await api.putConfig(patch);
      msg.textContent = "저장했습니다";
      msg.className = "msg ok";
    } catch (err) {
      msg.textContent = (err as Error).message;
      msg.className = "msg error";
    }
  });
  return () => {
    stopInstall();
    stopKanji();
  };
}
