/**
 * 가져오기 화면 (docs/06 §4.2, §10 T8·T20).
 * 출처 탭 → 검색 → 결과 목록 → 미리보기 → 저장 위치 → 끝([바로 연습] [읽기 다듬기] [서재에서 보기]).
 * - 출처: VocaDB(기본), Vocaloid Lyrics Wiki(Fandom REST), 붙여넣기(atwiki 등에서 손으로 복사).
 * - 미리보기의 줄마다 켜고 끄기·옵션은 core/lyrics.ts의 prepareLyrics로 화면에서 바로 다시 계산한다(서버를 다시 부르지 않음).
 * 주소: #/import?song=<VocaDB 곡 id> 미리보기, ?q=<검색어> VocaDB 검색, ?src=fandom&title=<제목>, ?src=paste.
 */
import "./import.css";
import { type ParenReading, normalizeNewlines, prepareLyrics } from "../../core/lyrics.ts";
import { api } from "../api.ts";
import { esc, practiceHref, readingHref } from "../dom.ts";
import { type FolderNode, libraryApi } from "../library-api.ts";
import {
  type NumberedTextarea,
  createPreviewRenderer,
  localPreviewLines,
  mapPreviewLineToRaw,
  renderPreviewLines,
  setupNumberedTextarea,
} from "../preview.ts";
import { ApiError, type ImportSource, type PreviewData, type SongOut, importApi } from "./import-api.ts";

type Tab = "vocadb" | "fandom" | "paste";
const TABS: [Tab, string][] = [
  ["vocadb", "VocaDB"],
  ["fandom", "Vocaloid Lyrics Wiki"],
  ["paste", "붙여넣기"],
];

/** 미리보기·저장 상태 */
type Draft = {
  raw: string;
  points: ParenReading[];
  /** 괄호 읽기를 바꾸지 않을 원문 줄 */
  off: Set<number>;
  noRuby: boolean;
  tidyBlank: boolean;
  expandRepeats: boolean;
  title: string;
  producer: string;
  singers: string[];
  folder: string;
  name: string;
  /** 사용자가 위치를 직접 고쳤는가 (곡명·P명이 바뀌어도 그대로 둔다) */
  folderTouched: boolean;
  nameTouched: boolean;
  source: ImportSource;
  /** 출처 설명 한 줄 (HTML) */
  origin: string;
  imported: string | null;
};

/** 기본 저장 위치(서버 defaultLocation과 같은 규칙의 간단판. 최종 정리는 서버가 한다). */
const FS_RE = /[/\\:*?"<>|]/g;
const FS_MAP: Record<string, string> = { "/": "／", "\\": "＼", ":": "：", "*": "＊", "?": "？", '"': "＂", "<": "＜", ">": "＞", "|": "｜" };
const seg = (s: string, fb: string) => s.trim().replace(FS_RE, (c) => FS_MAP[c]!).replace(/^\.+/, "").trim() || fb;
const defaultFolder = (producer: string) => (producer.trim() ? `vocaloid/${seg(producer, "_")}` : "vocaloid");
const defaultName = (title: string) => `${seg(title.replace(/\.txt$/i, ""), "무제")}.txt`;

function flatten(n: FolderNode, out: string[] = []): string[] {
  if (n.path !== "") out.push(n.path);
  for (const c of n.children) flatten(c, out);
  return out;
}

/** 원문 한 줄: 변환 지점에 표시 */
function rawLineHtml(line: string, pts: ParenReading[], off: boolean): string {
  let out = "";
  let pos = 0;
  for (const p of pts) {
    out += esc(line.slice(pos, p.col));
    out += `<mark class="${off ? "off" : ""}">${esc(line.slice(p.col, p.col + p.length))}</mark>`;
    pos = p.col + p.length;
  }
  return out + esc(line.slice(pos));
}

export async function show(root: HTMLElement, query: URLSearchParams, _rest = ""): Promise<() => void> {
  let tab: Tab = query.get("src") === "fandom" ? "fandom" : query.get("src") === "paste" ? "paste" : "vocadb";
  let draft: Draft | null = null;
  let disposed = false;
  let seq = 0; // 늦게 온 응답 버리기
  let folders: string[] = [];
  let textIds = new Set<string>();
  let vocaQ = query.get("q") ?? "";
  let vocaAll = false;
  let vocaStart = 0;
  /** VocaDB 찾기: 제목 검색 / P(아티스트) 검색 */
  let vocaMode: "title" | "p" = query.get("mode") === "p" ? "p" : "title";
  /** P 검색에서 고른 P. 고르면 그 P의 곡 목록을 보인다 */
  const artistQ = Number(query.get("artist"));
  let artist: { id: number; name: string } | null =
    Number.isInteger(artistQ) && artistQ > 0 ? { id: artistQ, name: query.get("an") ?? "" } : null;
  let vocaSort: "popular" | "new" = query.get("sort") === "new" ? "new" : "popular";
  let fandomQ = query.get("src") === "fandom" ? (query.get("title") ?? "") : "";
  const paste = { raw: "", title: "", producer: "", url: "", songId: undefined as number | undefined };

  root.innerHTML = `
    <section class="import">
      <h1>가져오기</h1>
      <div class="imp-tabs" role="tablist" aria-label="출처">
        ${TABS.map(([t, label]) => `<button type="button" role="tab" data-tab="${t}">${label}</button>`).join("")}
      </div>
      <div class="imp-find"></div>
      <p class="imp-msg" role="status" hidden></p>
      <div class="imp-results"></div>
      <div class="imp-preview" hidden></div>
    </section>`;
  const findEl = root.querySelector<HTMLElement>(".imp-find")!;
  const msgEl = root.querySelector<HTMLElement>(".imp-msg")!;
  const resultsEl = root.querySelector<HTMLElement>(".imp-results")!;
  const previewEl = root.querySelector<HTMLElement>(".imp-preview")!;
  const outPreview = createPreviewRenderer(() => previewEl.querySelector<HTMLElement>(".olines"));
  let rawEditCtrl: NumberedTextarea | null = null;

  function say(html: string, bad = false) {
    msgEl.hidden = html === "";
    msgEl.innerHTML = html;
    msgEl.classList.toggle("error", bad);
  }
  const setHash = (q: string) => history.replaceState(null, "", `#/import${q ? `?${q}` : ""}`);

  // 저장 위치 고르기용 (실패해도 화면은 쓸 수 있다)
  async function loadLibrary() {
    try {
      const [f, t] = await Promise.all([libraryApi.folders(), api.texts()]);
      folders = flatten(f.tree);
      textIds = new Set(t.map((x) => x.id));
    } catch {
      // 없어도 된다
    }
  }
  const libraryReady = loadLibrary();

  // ── 출처 탭과 찾기 ──
  function renderTabs() {
    root.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
    if (tab === "vocadb") {
      const p = vocaMode === "p";
      findEl.innerHTML = `<form class="imp-form">
          <span class="imp-mode" role="radiogroup" aria-label="찾는 방법">
            <label><input type="radio" name="mode" value="title" ${p ? "" : "checked"}> 제목</label>
            <label><input type="radio" name="mode" value="p" ${p ? "checked" : ""}> P</label>
          </span>
          <input type="search" name="q" value="${esc(vocaQ)}" placeholder="${p ? "P 이름 (예: Orangestar, deco27, ハチ)" : "곡 제목 (일본어·로마자)"}" aria-label="${p ? "P 이름" : "곡 제목"}">
          <label><input type="checkbox" name="all" ${vocaAll ? "checked" : ""}> 커버·리믹스도</label>
          <button type="submit">찾기</button>
        </form>`;
    } else if (tab === "fandom") {
      findEl.innerHTML = `<form class="imp-form">
          <input type="search" name="q" value="${esc(fandomQ)}" placeholder="페이지 제목(로마자 앞부분) 또는 위키 주소" aria-label="위키 검색어">
          <button type="submit">찾기</button>
          <button type="button" data-fandom-open>이 제목으로 열기</button>
        </form>
        <p class="hint">본문 검색은 막혀 있어 제목 앞부분으로 찾습니다(예: Senbonzakura, Melt). 위키 주소를 붙여 넣어도 됩니다. 가사는 CC BY-SA입니다.</p>`;
    } else {
      findEl.innerHTML = `<form class="imp-form paste">
          <label>곡명 <input name="title" value="${esc(paste.title)}" required></label>
          <label>P명 <input name="producer" value="${esc(paste.producer)}"></label>
          <label class="wide">출처 주소 <input name="url" value="${esc(paste.url)}" placeholder="https://…"></label>
          <textarea name="raw" rows="12" placeholder="가사를 붙여 넣으세요. 漢字（かんじ）·漢字(かんじ) 괄호 읽기는 미리보기에서 ＜＞로 바뀝니다." aria-label="가사">${esc(paste.raw)}</textarea>
          <button type="submit">미리보기</button>
        </form>`;
    }
    const input = findEl.querySelector<HTMLInputElement>("input[name=q], input[name=title]");
    if (input && !draft) input.focus();
  }

  function songRow(s: SongOut): string {
    const kind = ({ Original: "원곡", Remaster: "리마스터", Cover: "커버", Remix: "리믹스" } as Record<string, string>)[s.songType] ?? s.songType;
    return `<li>
        <button type="button" class="pick" data-song="${s.id}">${esc(s.name)}</button>
        <small class="meta">${esc(s.producers.join("・") || s.artistString)}${s.singers.length ? ` · ${esc(s.singers.join("・"))}` : ""}</small>
        <span class="tags"><span class="tag">${esc(kind)}</span>${s.hasJapaneseLyrics ? `<span class="tag ok">일본어 가사</span>` : `<span class="tag">가사 없음</span>`}${
          s.imported ? `<a class="tag imported" href="${practiceHref(s.imported)}" title="${esc(s.imported)}">가져옴</a>` : ""
        }<a class="ext" href="${esc(s.songUrl)}" target="_blank" rel="noopener">VocaDB</a></span>
      </li>`;
  }

  /** 지금 VocaDB 목록 상태(검색어·P·정렬)를 주소에 남긴다. song을 주면 연 곡도 함께 */
  function vocaHash(song?: number) {
    const h = new URLSearchParams();
    if (vocaQ.trim()) h.set("q", vocaQ.trim());
    if (vocaMode === "p") h.set("mode", "p");
    if (vocaMode === "p" && artist) {
      h.set("artist", String(artist.id));
      if (artist.name) h.set("an", artist.name);
      if (vocaSort === "new") h.set("sort", "new");
    }
    if (song !== undefined) h.set("song", String(song));
    setHash(h.toString());
  }

  /** 미리보기를 연 목록 줄. 저장·닫기 후 이 줄로 돌아온다 */
  let openedFrom: HTMLElement | null = null;
  const hasList = () => resultsEl.querySelector("li") !== null;
  /** 새로 찾기 전에: 열려 있던 미리보기를 닫고 목록을 다시 보인다 */
  function resetView() {
    if (draft) {
      draft = null;
      renderPreview();
    }
    resultsEl.hidden = false;
    openedFrom = null;
  }

  /** 미리보기를 닫고 목록으로 돌아간다(목록·스크롤 그대로). html은 위쪽 알림줄 */
  function backToList(html = "") {
    draft = null;
    renderPreview();
    resultsEl.hidden = false;
    if (tab === "vocadb") vocaHash();
    else if (tab === "fandom") setHash(fandomQ ? `src=fandom&q=${encodeURIComponent(fandomQ)}` : "src=fandom");
    say(html);
    const row = openedFrom?.isConnected ? openedFrom : null;
    if (row) {
      row.scrollIntoView({ block: "center" });
      row.classList.remove("just-saved");
      void row.offsetWidth; // 애니메이션 다시
      if (html) row.classList.add("just-saved");
    } else msgEl.scrollIntoView({ block: "nearest" });
  }

  /** P 검색: 아티스트 목록. 하나를 고르면 그 P의 곡(searchVoca) */
  async function searchArtists() {
    const q = vocaQ.trim();
    if (q === "") return;
    resetView();
    const my = ++seq;
    artist = null;
    say("P를 찾는 중…");
    vocaHash();
    try {
      const r = await importApi.artists(q);
      if (disposed || my !== seq) return;
      say(r.items.length === 0 ? `'${esc(q)}' 이름의 P를 찾지 못했습니다. 일본어 이름이나 다른 표기로 찾아 보세요.` : "P를 고르세요.");
      resultsEl.innerHTML = r.items.length
        ? `<ul class="artists">${r.items
            .map(
              (a) => `<li><button type="button" class="pick" data-artist="${a.id}" data-name="${esc(a.name)}">${esc(a.name)}</button>
                ${a.additionalNames ? `<small class="meta">${esc(a.additionalNames)}</small>` : ""}
                <span class="tags"><span class="tag">${esc(a.artistType)}</span><a class="ext" href="${esc(a.url)}" target="_blank" rel="noopener">VocaDB</a></span></li>`,
            )
            .join("")}</ul>`
        : "";
    } catch (e) {
      if (my === seq) say(`찾지 못했습니다: ${esc((e as Error).message)}`, true);
    }
  }

  async function searchVoca(more = false) {
    const q = vocaQ.trim();
    const byArtist = vocaMode === "p" && artist !== null;
    if (q === "" && !byArtist) return;
    if (!more) resetView();
    const my = ++seq;
    if (!more) vocaStart = 0;
    say("찾는 중…");
    vocaHash();
    try {
      const r = byArtist
        ? await importApi.search("", { all: vocaAll, start: vocaStart, max: 20, artist: artist!.id, sort: vocaSort })
        : await importApi.search(q, { all: vocaAll, start: vocaStart, max: 20 });
      if (disposed || my !== seq) return;
      say("");
      const rows = r.items.map(songRow).join("");
      const head = byArtist
        ? `<div class="artist-head"><b>${esc(artist!.name || `P ${artist!.id}`)}</b>의 곡 <span class="count">${r.totalCount}곡</span>
            <span class="imp-sort" role="group" aria-label="정렬">${(["popular", "new"] as const)
              .map((k) => `<button type="button" data-sort="${k}" aria-pressed="${vocaSort === k}">${k === "popular" ? "인기순" : "최신순"}</button>`)
              .join("")}</span>
            <button type="button" class="link" data-other-artist>다른 P 고르기</button></div>`
        : `<p class="count">${r.totalCount}곡</p>`;
      if (more) resultsEl.querySelector("ul")?.insertAdjacentHTML("beforeend", rows);
      else resultsEl.innerHTML = r.items.length === 0 ? `${byArtist ? head : ""}<p class="empty">결과가 없습니다.</p>` : `${head}<ul class="songs">${rows}</ul>`;
      vocaStart += r.items.length;
      resultsEl.querySelector(".more")?.remove();
      if (vocaStart < r.totalCount && r.items.length > 0) resultsEl.insertAdjacentHTML("beforeend", `<button type="button" class="more">더 보기</button>`);
    } catch (e) {
      if (my === seq) say(`찾지 못했습니다: ${esc((e as Error).message)}`, true);
    }
  }

  async function searchFandom() {
    const q = fandomQ.trim();
    if (q === "") return;
    if (/^https?:\/\//.test(q)) return openFandom(q);
    resetView();
    const my = ++seq;
    say("찾는 중…");
    try {
      const r = await importApi.fandomSearch(q);
      if (disposed || my !== seq) return;
      say(r.items.length === 0 ? `제목이 '${esc(q)}'로 시작하는 페이지가 없습니다. 로마자 제목이나 위키 주소로 찾아 보세요.` : "");
      resultsEl.innerHTML =
        r.items.length === 0
          ? ""
          : `<ul class="songs">${r.items
              .map(
                (p) => `<li><button type="button" class="pick" data-page="${esc(p.key)}">${esc(p.title)}</button>
                  <span class="tags">${p.imported ? `<a class="tag imported" href="${practiceHref(p.imported)}">가져옴</a>` : ""}<a class="ext" href="${esc(p.url)}" target="_blank" rel="noopener">위키</a></span></li>`,
              )
              .join("")}</ul>`;
    } catch (e) {
      if (my === seq) say(`찾지 못했습니다: ${esc((e as Error).message)}`, true);
    }
  }

  // ── 미리보기 열기 ──
  function startDraft(p: PreviewData, origin: string, imported: string | null) {
    draft = {
      raw: p.raw,
      points: p.points,
      off: new Set(),
      noRuby: false,
      tidyBlank: true,
      expandRepeats: false,
      title: p.title,
      producer: p.producer,
      singers: p.singers,
      folder: p.folder,
      name: p.name,
      folderTouched: false,
      nameTouched: false,
      source: p.source,
      origin,
      imported,
    };
    say("");
    void libraryReady.then(() => {
      if (!disposed) renderPreview();
    });
    renderPreview();
    if (hasList()) resultsEl.hidden = true; // 목록은 그대로 두고 가린다(← 목록으로)
    previewEl.scrollIntoView({ block: "start" });
  }

  async function openSong(id: number) {
    const my = ++seq;
    say("가사를 받는 중…");
    vocaHash(id);
    try {
      const p = await importApi.preview(id);
      if (disposed || my !== seq) return;
      const follow = p.lyricsSong.id !== p.song.id ? ` · 커버라서 원곡(<a href="${esc(p.lyricsSong.songUrl)}" target="_blank" rel="noopener">${esc(p.lyricsSong.name)}</a>)의 가사` : "";
      const lyr = p.lyrics.source ? ` · 가사 출처 ${p.lyrics.url ? `<a href="${esc(p.lyrics.url)}" target="_blank" rel="noopener">${esc(p.lyrics.source)}</a>` : esc(p.lyrics.source)}` : "";
      startDraft(p, `<a href="${esc(p.song.songUrl)}" target="_blank" rel="noopener">VocaDB</a>${follow}${lyr}`, p.song.imported ?? p.lyricsSong.imported);
    } catch (e) {
      if (my !== seq) return;
      const song = e instanceof ApiError ? (e.body.song as SongOut | undefined) : undefined;
      if (song) {
        say(
          `'${esc(song.name)}'에는 VocaDB에 일본어 원문 가사가 없습니다. <button type="button" data-to-paste="${song.id}">붙여넣기로 가져오기</button> <a href="${esc(song.songUrl)}" target="_blank" rel="noopener">VocaDB에서 보기</a>`,
          true,
        );
        paste.title = song.name;
        paste.producer = song.producers.join("・");
        paste.url = song.songUrl;
        paste.songId = song.id;
      } else say(`가사를 받지 못했습니다: ${esc((e as Error).message)}`, true);
    }
  }

  async function openFandom(title: string) {
    const my = ++seq;
    say("위키 페이지를 받는 중…");
    setHash(`src=fandom&title=${encodeURIComponent(title)}`);
    try {
      const p = await importApi.fandomPreview(title);
      if (disposed || my !== seq) return;
      startDraft(p, `<a href="${esc(p.page.url)}" target="_blank" rel="noopener">Vocaloid Lyrics Wiki: ${esc(p.page.title)}</a> · ${esc(p.source.license ?? "CC-BY-SA")}`, p.imported);
    } catch (e) {
      if (my !== seq) return;
      say(`가사를 받지 못했습니다: ${esc((e as Error).message)}`, true);
    }
  }

  function openPaste() {
    const raw = normalizeNewlines(paste.raw);
    if (raw.trim() === "") return say("가사를 붙여 넣으세요.", true);
    if (paste.title.trim() === "") return say("곡명을 적으세요.", true);
    const { text, points } = prepareLyrics(raw, { title: paste.title, producer: paste.producer });
    const source: ImportSource = { kind: "paste" };
    if (paste.url.trim()) source.url = paste.url.trim();
    if (paste.songId !== undefined) source.songId = paste.songId;
    startDraft(
      {
        raw,
        points,
        text,
        title: paste.title.trim(),
        producer: paste.producer.trim(),
        singers: [],
        folder: defaultFolder(paste.producer),
        name: defaultName(paste.title),
        id: "",
        exists: false,
        source,
      },
      paste.url.trim() ? `붙여넣기 · <a href="${esc(paste.url.trim())}" target="_blank" rel="noopener">출처</a>` : "붙여넣기",
      null,
    );
  }

  // ── 미리보기 그리기 ──
  function computed(d: Draft) {
    return prepareLyrics(d.raw, {
      rubyOffLines: d.off,
      noRuby: d.noRuby,
      tidyBlank: d.tidyBlank,
      expandRepeats: d.expandRepeats,
      title: d.title,
      producer: d.producer,
    });
  }

  function renderRaw(d: Draft): string {
    const byLine = new Map<number, ParenReading[]>();
    for (const p of d.points) byLine.set(p.line, [...(byLine.get(p.line) ?? []), p]);
    return d.raw
      .split("\n")
      .map((l, i) => {
        const pts = byLine.get(i) ?? [];
        const off = d.noRuby || d.off.has(i);
        const toggle = pts.length
          ? `<label class="rt-toggle" title="이 줄의 괄호 읽기를 ＜＞로 바꾸기"><input type="checkbox" data-line="${i}" ${off ? "" : "checked"} ${d.noRuby ? "disabled" : ""}>루비</label>`
          : "";
        return `<div class="rl${pts.length ? " has-pt" : ""}" data-raw-line="${i + 1}"><span class="ln">${i + 1}</span><span class="tx">${rawLineHtml(l, pts, off) || "&nbsp;"}</span>${toggle}</div>`;
      })
      .join("");
  }

  function idOf(d: Draft) {
    const name = d.name.trim() ? (d.name.trim().endsWith(".txt") ? d.name.trim() : `${d.name.trim()}.txt`) : defaultName(d.title);
    const folder = d.folder.split("/").map((s) => s.trim()).filter(Boolean).join("/");
    return folder ? `${folder}/${name}` : name;
  }

  /** 원문 첫 줄에는 # 제목이 없는데 미리보기에 자동 제목 줄이 붙었는가 */
  const hasAutoTitle = (d: Draft, text: string) =>
    /^#\s+/.test(text.trimStart()) && !/^#\s+/.test(d.raw.trimStart());

  function renderPreview() {
    const d = draft;
    rawEditCtrl = null;
    if (!d) {
      outPreview.cancel();
      previewEl.hidden = true;
      previewEl.innerHTML = "";
      return;
    }
    const { text } = computed(d);
    const skipTitleNum = hasAutoTitle(d, text);
    const on = d.noRuby ? 0 : d.points.filter((p) => !d.off.has(p.line)).length;
    previewEl.hidden = false;
    previewEl.innerHTML = `
      <div class="pv-head">
        ${hasList() ? `<button type="button" class="pv-back" data-back-list>← 목록으로</button>` : ""}
        <h2>미리보기: ${esc(d.title)}${d.producer ? ` <small>/ ${esc(d.producer)}</small>` : ""}</h2>
        <small class="origin">${d.origin}</small>
        ${d.imported ? `<p class="warn">이미 가져온 곡입니다: <a href="${practiceHref(d.imported)}">${esc(d.imported)}</a></p>` : ""}
      </div>
      <div class="pv-opts">
        <label><input type="checkbox" data-opt="ruby" ${d.noRuby ? "" : "checked"}> 괄호 읽기 → ＜＞ <small>(${on}/${d.points.length}곳)</small></label>
        <label><input type="checkbox" data-opt="tidy" ${d.tidyBlank ? "checked" : ""}> 빈 줄 정리</label>
        <label><input type="checkbox" data-opt="repeat" ${d.expandRepeats ? "checked" : ""}> 반복 표기(×2) 펼치기</label>
        <button type="button" data-edit-raw>원문 수정</button>
      </div>
      <div class="pv-cols">
        <div class="pv-out" aria-label="앱에서 보일 모양"><h3>앱에서 보일 모양 <small class="pv-legend"><span class="seg auto">자동</span> <span class="seg file">본문 루비</span> <span class="seg unread">읽기 없음</span></small></h3><div class="olines">${renderPreviewLines(localPreviewLines(text), { skipLeadingTitleNumber: skipTitleNum })}</div></div>
        <div class="pv-raw" aria-label="원문"><h3>원문</h3><div class="rlines">${renderRaw(d)}</div></div>
      </div>
      ${renderSave(d)}`;
    outPreview.update(text, { immediate: true, skipLeadingTitleNumber: skipTitleNum });
  }

  function renderSave(d: Draft): string {
    const id = idOf(d);
    const exists = textIds.has(id);
    return `<form class="pv-save">
        <h3>저장 위치</h3>
        <div class="grid">
          <label>곡명 <input name="title" value="${esc(d.title)}" required></label>
          <label>P명 <input name="producer" value="${esc(d.producer)}"></label>
          <label>폴더 <input name="folder" value="${esc(d.folder)}" list="imp-folders" placeholder="(맨 위)"></label>
          <label>파일 이름 <input name="name" value="${esc(d.name)}"></label>
        </div>
        <datalist id="imp-folders">${folders.map((f) => `<option value="${esc(f)}">`).join("")}</datalist>
        <p class="target">저장할 글: <code>${esc(id)}</code> ${exists ? `<span class="error">같은 이름의 글이 이미 있습니다. 이름을 바꾸세요.</span>` : ""}</p>
        <button type="submit" class="primary">저장</button>
      </form>`;
  }

  /** 저장 위치 줄만 다시 그린다(입력 중 포커스를 잃지 않게). */
  function refreshTarget() {
    const d = draft;
    const p = previewEl.querySelector(".pv-save .target");
    if (!d || !p) return;
    const id = idOf(d);
    p.innerHTML = `저장할 글: <code>${esc(id)}</code> ${textIds.has(id) ? `<span class="error">같은 이름의 글이 이미 있습니다. 이름을 바꾸세요.</span>` : ""}`;
  }
  function refreshOut() {
    const d = draft;
    if (!d) return;
    const { text } = computed(d);
    outPreview.update(text, { skipLeadingTitleNumber: hasAutoTitle(d, text) });
  }

  async function save() {
    const d = draft;
    if (!d) return;
    if (!d.title.trim()) return say("곡명을 적으세요.", true);
    const { text } = computed(d);
    const btn = previewEl.querySelector<HTMLButtonElement>(".pv-save button[type=submit]");
    if (btn) btn.disabled = true;
    try {
      const r = await importApi.save({
        text,
        folder: d.folder.split("/").map((s) => s.trim()).filter(Boolean).join("/"),
        name: d.name.trim() || undefined,
        title: d.title.trim(),
        producer: d.producer.trim() || undefined,
        singers: d.singers.length ? d.singers : undefined,
        source: d.source,
      });
      if (disposed) return;
      const folder = r.id.includes("/") ? r.id.slice(0, r.id.lastIndexOf("/")) : "";
      const links = `<a class="primary" href="${practiceHref(r.id)}">바로 연습</a>
            <a href="${readingHref(r.id)}">읽기 다듬기</a>
            <a href="${folder ? `#/?f=${encodeURIComponent(folder)}` : "#/"}">서재에서 보기</a>`;
      if (hasList()) {
        // 목록으로 돌아가 다른 곡을 이어서 고른다. 고른 줄에 '가져옴' 표시
        const tags = openedFrom?.querySelector(".tags");
        if (tags && !tags.querySelector(".imported")) {
          tags.insertAdjacentHTML("afterbegin", `<a class="tag imported" href="${practiceHref(r.id)}" title="${esc(r.id)}">가져옴</a>`);
        }
        backToList(`<span class="saved-msg">저장했습니다: <code>${esc(r.id)}</code></span> <span class="links">${links}</span>`);
        return;
      }
      draft = null;
      previewEl.hidden = true;
      resultsEl.innerHTML = "";
      say("");
      findEl.innerHTML = `<div class="imp-done">
          <h2>저장했습니다</h2>
          <p><code>${esc(r.id)}</code></p>
          <p class="links">
            ${links}
            <button type="button" data-again>다른 곡 가져오기</button>
          </p>
        </div>`;
      setHash("");
    } catch (e) {
      if (btn) btn.disabled = false;
      say(`저장하지 못했습니다: ${esc((e as Error).message)}`, true);
    }
  }

  // ── 이벤트 ──
  root.addEventListener("click", (ev) => {
    const t = ev.target as HTMLElement;
    const tabBtn = t.closest<HTMLElement>("[data-tab]");
    if (tabBtn) {
      tab = tabBtn.dataset.tab as Tab;
      ++seq;
      resetView();
      resultsEl.innerHTML = "";
      say("");
      setHash(tab === "vocadb" ? "" : `src=${tab}`);
      renderTabs();
      return;
    }
    const ar = t.closest<HTMLElement>("[data-artist]");
    if (ar) {
      artist = { id: Number(ar.dataset.artist), name: ar.dataset.name ?? "" };
      return void searchVoca();
    }
    const sortBtn = t.closest<HTMLElement>("[data-sort]");
    if (sortBtn) {
      vocaSort = sortBtn.dataset.sort === "new" ? "new" : "popular";
      return void searchVoca();
    }
    if (t.closest("[data-other-artist]")) return void searchArtists();
    if (t.closest("[data-back-list]")) return void backToList();
    const song = t.closest<HTMLElement>("[data-song]");
    if (song) {
      openedFrom = song.closest("li");
      return void openSong(Number(song.dataset.song));
    }
    const page = t.closest<HTMLElement>("[data-page]");
    if (page) {
      openedFrom = page.closest("li");
      return void openFandom(page.dataset.page!);
    }
    if (t.closest(".more")) return void searchVoca(true);
    if (t.closest("[data-fandom-open]")) {
      const q = findEl.querySelector<HTMLInputElement>("input[name=q]")?.value.trim() ?? "";
      if (q) {
        fandomQ = q;
        void openFandom(q);
      }
      return;
    }
    if (t.closest("[data-to-paste]")) {
      tab = "paste";
      say("");
      setHash("src=paste");
      renderTabs();
      return;
    }
    if (t.closest("[data-again]")) {
      setHash(tab === "vocadb" ? "" : `src=${tab}`);
      renderTabs();
      return;
    }
    if (t.closest("[data-edit-raw]") && draft) {
      const box = previewEl.querySelector<HTMLElement>(".pv-raw .rlines");
      if (!box || box.querySelector("textarea")) return;
      box.innerHTML = `<div class="ta-wrap raw-edit-wrap"><div class="ta-gutter" aria-hidden="true"></div><textarea class="raw-edit" aria-label="원문 수정" lang="ja" spellcheck="false">${esc(draft.raw)}</textarea></div><button type="button" data-raw-done>수정 끝</button>`;
      rawEditCtrl = setupNumberedTextarea(box.querySelector<HTMLElement>(".raw-edit-wrap")!);
      box.querySelector<HTMLTextAreaElement>("textarea")!.focus();
      return;
    }
    const olLn = t.closest<HTMLButtonElement>(".pv-out .ol-ln[data-ol-line]");
    if (olLn && draft) {
      const rawLine = mapPreviewLineToRaw(draft.raw, computed(draft).text, Number(olLn.dataset.olLine));
      if (rawEditCtrl) {
        rawEditCtrl.scrollToLine(rawLine);
      } else {
        const box = previewEl.querySelector<HTMLElement>(".pv-raw .rlines");
        const row = box?.querySelector<HTMLElement>(`.rl[data-raw-line="${rawLine}"]`);
        if (box && row) {
          box.querySelectorAll(".rl.jump-hi").forEach((el) => el.classList.remove("jump-hi"));
          const top = row.offsetTop - box.offsetTop - box.clientHeight / 2 + row.clientHeight / 2;
          box.scrollTop = Math.max(0, top);
          row.classList.add("jump-hi");
        }
      }
      return;
    }
    if (t.closest("[data-raw-done]") && draft) {
      const ta = previewEl.querySelector<HTMLTextAreaElement>(".raw-edit");
      if (ta) {
        draft.raw = normalizeNewlines(ta.value);
        draft.points = prepareLyrics(draft.raw).points;
        draft.off.clear(); // 줄 번호가 바뀌었을 수 있다
      }
      renderPreview();
    }
  });

  root.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const form = ev.target as HTMLFormElement;
    if (form.classList.contains("pv-save")) return void save();
    const fd = new FormData(form);
    if (tab === "vocadb") {
      vocaQ = String(fd.get("q") ?? "");
      vocaAll = fd.get("all") !== null;
      vocaMode = fd.get("mode") === "p" ? "p" : "title";
      if (vocaMode === "p") void searchArtists();
      else void searchVoca();
    } else if (tab === "fandom") {
      fandomQ = String(fd.get("q") ?? "");
      void searchFandom();
    } else {
      paste.raw = String(fd.get("raw") ?? "");
      paste.title = String(fd.get("title") ?? "");
      paste.producer = String(fd.get("producer") ?? "");
      paste.url = String(fd.get("url") ?? "");
      openPaste();
    }
  });

  root.addEventListener("change", (ev) => {
    const t = ev.target as HTMLInputElement;
    // 제목/P 바꾸기: 입력 칸 안내만 바꾼다(찾기는 찾기 버튼으로)
    if (t.name === "mode" && t.closest(".imp-form")) {
      vocaMode = t.value === "p" ? "p" : "title";
      const q = findEl.querySelector<HTMLInputElement>("input[name=q]");
      if (q) {
        q.placeholder = vocaMode === "p" ? "P 이름 (예: Orangestar, deco27, ハチ)" : "곡 제목 (일본어·로마자)";
        q.setAttribute("aria-label", vocaMode === "p" ? "P 이름" : "곡 제목");
        q.focus();
      }
      return;
    }
    const d = draft;
    if (!d) return;
    if (t.dataset.line !== undefined) {
      const n = Number(t.dataset.line);
      if (t.checked) d.off.delete(n);
      else d.off.add(n);
      renderPreview();
    } else if (t.dataset.opt) {
      if (t.dataset.opt === "ruby") d.noRuby = !t.checked;
      if (t.dataset.opt === "tidy") d.tidyBlank = t.checked;
      if (t.dataset.opt === "repeat") d.expandRepeats = t.checked;
      renderPreview();
    }
  });

  // 저장 위치 입력: 곡명·P명이 바뀌면 (손대지 않은) 기본 위치도 따라 바뀐다.
  root.addEventListener("input", (ev) => {
    const t = ev.target as HTMLInputElement;
    const d = draft;
    if (!d || !t.closest(".pv-save")) return;
    const form = t.closest<HTMLFormElement>(".pv-save")!;
    const set = (n: string, v: string) => {
      const el = form.querySelector<HTMLInputElement>(`input[name=${n}]`);
      if (el) el.value = v;
    };
    if (t.name === "title") {
      d.title = t.value;
      if (!d.nameTouched) set("name", (d.name = defaultName(t.value)));
      refreshOut();
    } else if (t.name === "producer") {
      d.producer = t.value;
      if (!d.folderTouched) set("folder", (d.folder = defaultFolder(t.value)));
      refreshOut();
    } else if (t.name === "folder") {
      d.folder = t.value;
      d.folderTouched = true;
    } else if (t.name === "name") {
      d.name = t.value;
      d.nameTouched = true;
    }
    refreshTarget();
  });

  renderTabs();
  const songQ = Number(query.get("song"));
  const listQ = tab === "vocadb" && ((vocaMode === "p" && artist) || vocaQ);
  if (Number.isInteger(songQ) && songQ > 0 && listQ) {
    // 새로고침: 목록을 다시 만든 뒤 그 곡을 연다
    void searchVoca().then(() => {
      if (disposed) return;
      openedFrom = resultsEl.querySelector(`[data-song="${songQ}"]`)?.closest("li") ?? null;
      void openSong(songQ);
    });
  } else if (Number.isInteger(songQ) && songQ > 0) void openSong(songQ);
  else if (tab === "fandom" && fandomQ) void openFandom(fandomQ);
  else if (tab === "vocadb" && vocaMode === "p" && artist) void searchVoca();
  else if (tab === "vocadb" && vocaMode === "p" && vocaQ) void searchArtists();
  else if (tab === "vocadb" && vocaQ) void searchVoca();

  return () => {
    disposed = true;
    outPreview.cancel();
  };
}
