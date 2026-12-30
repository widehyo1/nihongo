/**
 * 서재 화면 (docs/06 §3, §4.1, §10 T3·T8). 왼쪽 폴더 트리, 오른쪽 그 폴더의 글.
 * - 맨 위에 '최근 친 글'·'이어서 칠 글' 가상 폴더.
 * - 새 폴더·이름 바꾸기·끌어서 옮기기·휴지통은 /api/folders(T1)로. 옮겨도 기록은 서버가 잇는다(T2).
 * - 검색창 하나로 내 글과 VocaDB를 함께 찾는다. VocaDB 결과를 고르면 가져오기 미리보기로 간다(§2, §5.3).
 * 고른 폴더는 주소(#/?f=…)와 브라우저에 남긴다.
 */
import "./list.css";
import { type TextEntry, api } from "./api.ts";
import { esc, practiceHref, preferredInput, readPracticeHref, readingHref, setPreferredInput } from "./dom.ts";
import { type EntryKind, type FolderNode, baseOf, joinPath, libraryApi, parentOf } from "./library-api.ts";
import { type SongOut, importApi } from "./views/import-api.ts";

/** 오른쪽에 보이는 것: 폴더 하나, 가상 폴더, 검색 결과 */
type View = { kind: "folder"; path: string } | { kind: "recent" } | { kind: "resume" };

const VIEW_KEY = "nihongo.libraryView";
const OPEN_KEY = "nihongo.libraryOpen";
const DRAG_TYPE = "application/x-nihongo-entry";
const RECENT_MAX = 30;

function loadJson<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}
function saveJson(key: string, v: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    // 저장 못 해도 화면은 그대로
  }
}

function viewFromHash(): View | null {
  const q = new URLSearchParams(location.hash.split("?", 2)[1] ?? "");
  const v = q.get("v");
  if (v === "recent" || v === "resume") return { kind: v };
  const f = q.get("f");
  return f === null ? null : { kind: "folder", path: f };
}
function viewHash(v: View): string {
  if (v.kind !== "folder") return `#/?v=${v.kind}`;
  return v.path === "" ? "#/" : `#/?f=${encodeURIComponent(v.path)}`;
}
const sameView = (a: View, b: View) => a.kind === b.kind && (a.kind !== "folder" || a.path === (b as { path: string }).path);

function findNode(n: FolderNode, path: string): FolderNode | null {
  if (n.path === path) return n;
  for (const c of n.children) {
    const f = findNode(c, path);
    if (f) return f;
  }
  return null;
}

const byRecent = (a: TextEntry, b: TextEntry) => (b.lastPlayed ?? "").localeCompare(a.lastPlayed ?? "");

/** 글 한 줄. 기존 목록의 선택자(li[data-id] a.start, .resume, .test, .reading-link)를 그대로 쓴다. .study-link = 예습(T19, text: 덱) */
function item(t: TextEntry, showFolder: boolean): string {
  if (t.error) return `<li class="error">${esc(t.title)} <small>${esc(t.error)}</small></li>`;
  const meta = [`${t.chars.toLocaleString()}字`, `${t.lines}行`];
  if (t.best) meta.push(`최고 ${Math.round(t.best.kpm)}타/분 · ${t.best.accuracy.toFixed(1)}%`);
  if (t.plays) meta.push(`${t.plays}회`);
  const folder = parentOf(t.id);
  const where = showFolder ? `<small class="where">${esc(folder === "" ? "/" : `${folder}/`)}</small>` : "";
  const resume =
    t.resumeLine !== undefined
      ? `<a class="resume" href="${practiceHref(t.id, "free", t.resumeLine, t.resumeSeg ?? 0)}">이어서 ${t.resumeLine + 1}행${t.resumeSeg ? " 중간" : ""}부터</a>`
      : "";
  return `<li data-id="${esc(t.id)}" draggable="true">
      <a class="start" href="${practiceHref(t.id)}">${esc(t.title)}</a>
      ${where}
      <small class="meta">${meta.map(esc).join(" · ")}</small>
      <span class="actions">${resume}<a class="test" href="${practiceHref(t.id, "test")}">検定 5分</a><a class="read-practice-link" href="${readPracticeHref(t.id)}" title="후리가나 없이 문맥 독음 연습">독음</a><a class="reading-link" href="${readingHref(t.id)}">읽기</a><a class="study-link" href="#/study?deck=${encodeURIComponent(`text:${t.id}`)}" title="이 글의 단어·한자를 먼저 익히기 (docs/06 §5.3)">예습</a>
        <button type="button" class="ent-btn" data-act="rename">이름</button><button type="button" class="ent-btn" data-act="trash">휴지통</button></span>
    </li>`;
}

export async function showList(root: HTMLElement): Promise<() => void> {
  const [config, texts0, folders0] = await Promise.all([
    api.config(),
    api.texts(),
    libraryApi.folders().catch(() => null), // 폴더 API가 실패해도 목록은 보인다
  ]);
  let texts = texts0;
  let tree: FolderNode = folders0?.tree ?? { path: "", name: "", count: 0, total: 0, children: [] };
  const open = new Set<string>(loadJson<string[]>(OPEN_KEY, []));
  let view: View = viewFromHash() ?? loadJson<View | null>(VIEW_KEY, null) ?? { kind: "folder", path: "" };
  if (view.kind === "folder" && !findNode(tree, view.path)) view = { kind: "folder", path: "" };
  let query = "";
  let vocaTimer: ReturnType<typeof setTimeout> | undefined;
  let vocaSeq = 0;
  let disposed = false;

  const rootName = config.textsDir.split(/[\\/]/).filter(Boolean).at(-1) ?? "texts";

  root.innerHTML = `
    <section class="list library">
      <header>
        <h1>長文練習</h1>
        <span class="input-toggle" role="group" aria-label="입력 방식">입력:
          ${(["romaji", "ime"] as const)
            .map((m) => `<button data-input="${m}" aria-pressed="${(preferredInput() ?? config.inputMode) === m}">${m === "romaji" ? "로마자" : "IME"}</button>`)
            .join("")}
        </span>
        <input type="search" class="lib-search" autocomplete="off" spellcheck="false" placeholder="내 글 · VocaDB 검색" aria-label="서재 검색">
        <a class="kana-link" href="#/kana">가나 입력표</a>
      </header>
      <p class="lib-msg" role="status" hidden></p>
      <div class="lib-transfer" hidden>
        <form class="lib-import-form">
          <label>서재 ZIP <input type="file" name="zip" accept=".zip,application/zip" required></label>
          <label><input type="checkbox" name="overwrite"> 같은 이름의 글 덮어쓰기</label>
          <button type="submit" class="primary">가져오기</button>
          <button type="button" class="lib-import-cancel">닫기</button>
        </form>
      </div>
      <div class="lib-body">
        <nav class="lib-tree" aria-label="폴더"></nav>
        <div class="lib-main"></div>
      </div>
      <small class="lib-dir">texts: ${esc(config.textsDir)}</small>
    </section>`;
  const treeEl = root.querySelector<HTMLElement>(".lib-tree")!;
  const mainEl = root.querySelector<HTMLElement>(".lib-main")!;
  const msgEl = root.querySelector<HTMLElement>(".lib-msg")!;
  const transferEl = root.querySelector<HTMLElement>(".lib-transfer")!;
  const importForm = root.querySelector<HTMLFormElement>(".lib-import-form")!;
  const searchEl = root.querySelector<HTMLInputElement>(".lib-search")!;
  searchEl.value = "";
  requestAnimationFrame(() => {
    if (!disposed && query === "" && document.activeElement !== searchEl && searchEl.value !== "") searchEl.value = "";
  });

  function say(text: string, bad = false) {
    msgEl.hidden = text === "";
    msgEl.textContent = text;
    msgEl.classList.toggle("error", bad);
  }
  function sayHtml(html: string) {
    msgEl.hidden = html === "";
    msgEl.innerHTML = html;
    msgEl.classList.remove("error");
  }

  function setView(v: View) {
    view = v;
    saveJson(VIEW_KEY, v);
    history.replaceState(null, "", viewHash(v));
    if (query !== "") {
      query = "";
      searchEl.value = "";
    }
    render();
  }

  // ── 왼쪽 트리 ──
  function nodeHtml(n: FolderNode, depth: number): string {
    const isRoot = n.path === "";
    const opened = isRoot || open.has(n.path);
    const sel = view.kind === "folder" && view.path === n.path;
    const twisty =
      n.children.length > 0 && !isRoot
        ? `<button type="button" class="twisty" data-toggle="${esc(n.path)}" aria-expanded="${opened}" aria-label="${opened ? "접기" : "펴기"}">${opened ? "▾" : "▸"}</button>`
        : `<span class="twisty"></span>`;
    const kids = opened && n.children.length > 0 ? `<ul>${n.children.map((c) => nodeHtml(c, depth + 1)).join("")}</ul>` : "";
    return `<li><div class="node${sel ? " selected" : ""}" data-folder="${esc(n.path)}" ${isRoot ? "" : 'draggable="true"'} style="--depth:${depth}">
        ${twisty}<button type="button" class="folder-btn" data-go="${esc(n.path)}">${esc(isRoot ? rootName : n.name)}</button><small class="cnt">${n.total}</small>
      </div>${kids}</li>`;
  }

  function renderTree() {
    const recent = texts.filter((t) => t.lastPlayed).length;
    const resume = texts.filter((t) => t.resumeLine !== undefined).length;
    treeEl.innerHTML = `
      <ul class="virtual">
        <li><div class="node${view.kind === "recent" ? " selected" : ""}"><span class="twisty"></span><button type="button" class="folder-btn" data-virtual="recent">최근 친 글</button><small class="cnt">${Math.min(recent, RECENT_MAX)}</small></div></li>
        <li><div class="node${view.kind === "resume" ? " selected" : ""}"><span class="twisty"></span><button type="button" class="folder-btn" data-virtual="resume">이어서 칠 글</button><small class="cnt">${resume}</small></div></li>
      </ul>
      <ul class="folders">${nodeHtml(tree, 0)}</ul>
      <div class="lib-tree-actions">
        <a class="tree-act" href="${libraryApi.exportUrl()}" download>서재 내보내기</a>
        <button type="button" class="tree-act" data-lib-import>서재 가져오기</button>
      </div>`;
  }

  // ── 오른쪽 ──
  function folderActions(path: string): string {
    const newHref = path === "" ? "#/new" : `#/new?f=${encodeURIComponent(path)}`;
    const buttons = [
      `<a class="folder-new-text primary" href="${newHref}">새 글</a>`,
      `<button type="button" data-folder-act="new">새 폴더</button>`,
    ];
    if (path !== "") {
      buttons.push(`<button type="button" data-folder-act="rename">이름 바꾸기</button>`);
      buttons.push(`<button type="button" data-folder-act="trash">휴지통으로</button>`);
    }
    return `<span class="folder-actions">${buttons.join("")}</span>`;
  }

  function crumbs(path: string): string {
    const parts = path === "" ? [] : path.split("/");
    const out = [`<a href="${viewHash({ kind: "folder", path: "" })}" data-go="">${esc(rootName)}</a>`];
    parts.forEach((p, i) => {
      const sub = parts.slice(0, i + 1).join("/");
      out.push(`<a href="${viewHash({ kind: "folder", path: sub })}" data-go="${esc(sub)}">${esc(p)}</a>`);
    });
    return out.join(" / ");
  }

  function renderMain() {
    if (query !== "") return renderSearch();
    if (texts.length === 0 && tree.children.length === 0) {
      mainEl.innerHTML = `<div class="lib-head"><h2 class="crumbs">${crumbs("")}</h2>${folderActions("")}</div>
        <p>글이 없습니다. <a href="#/new">새 글</a>을 쓰거나 ${esc(config.textsDir)}에 .txt 파일을 넣거나 <a href="#/import">가져오기</a>에서 가사를 가져오세요.</p>`;
      return;
    }
    if (view.kind === "recent" || view.kind === "resume") {
      const list =
        view.kind === "recent"
          ? texts.filter((t) => t.lastPlayed).sort(byRecent).slice(0, RECENT_MAX)
          : texts.filter((t) => t.resumeLine !== undefined).sort(byRecent);
      const title = view.kind === "recent" ? "최근 친 글" : "이어서 칠 글";
      mainEl.innerHTML = `<div class="lib-head"><h2>${title}</h2></div>
        ${list.length === 0 ? `<p class="empty">${view.kind === "recent" ? "아직 친 글이 없습니다." : "이어서 칠 글이 없습니다."}</p>` : `<ul>${list.map((t) => item(t, true)).join("")}</ul>`}`;
      return;
    }
    const node = findNode(tree, view.path);
    const path = view.path;
    const here = texts.filter((t) => parentOf(t.id) === path);
    const subs = node?.children ?? [];
    mainEl.innerHTML = `
      <div class="lib-head"><h2 class="crumbs">${crumbs(view.path)}</h2>${folderActions(view.path)}</div>
      ${subs.length > 0 ? `<div class="subfolders">${subs.map((s) => `<button type="button" class="chip" data-go="${esc(s.path)}" data-folder="${esc(s.path)}" draggable="true">${esc(s.name)} <small>${s.total}</small></button>`).join("")}</div>` : ""}
      ${here.length === 0 ? `<p class="empty">이 폴더에 바로 든 글이 없습니다.${subs.length > 0 ? " 하위 폴더를 열어 보세요." : ""}</p>` : `<ul>${here.map((t) => item(t, false)).join("")}</ul>`}`;
  }

  function songRow(s: SongOut): string {
    const kind = s.songType === "Original" ? "원곡" : s.songType === "Cover" ? "커버" : esc(s.songType);
    const lyr = s.hasJapaneseLyrics ? `<span class="tag ok">일본어 가사</span>` : `<span class="tag">가사 없음</span>`;
    const imp = s.imported
      ? `<a class="tag imported" href="${practiceHref(s.imported)}" title="${esc(s.imported)}">가져옴</a>`
      : "";
    return `<li class="voca"><a class="voca-pick" href="#/import?song=${s.id}">${esc(s.name)}</a>
      <small class="meta">${esc(s.producers.join("・") || s.artistString)}${s.singers.length ? ` · ${esc(s.singers.join("・"))}` : ""}</small>
      <span class="actions"><span class="tag">${kind}</span>${lyr}${imp}</span></li>`;
  }

  function renderSearch() {
    const q = query.toLowerCase();
    const mine = texts.filter((t) => !t.error && (t.title.toLowerCase().includes(q) || t.id.toLowerCase().includes(q)));
    mainEl.innerHTML = `
      <div class="lib-head"><h2>검색: ${esc(query)}</h2></div>
      <h3>내 글 <small>${mine.length}</small></h3>
      ${mine.length === 0 ? `<p class="empty">맞는 글이 없습니다.</p>` : `<ul>${mine.map((t) => item(t, true)).join("")}</ul>`}
      <h3>VocaDB <small class="voca-state">찾는 중…</small></h3>
      <ul class="voca-results"></ul>`;
  }

  async function searchVoca(q: string) {
    const seq = ++vocaSeq;
    try {
      const r = await importApi.search(q, { max: 20 });
      if (disposed || seq !== vocaSeq || query !== q) return;
      const state = mainEl.querySelector(".voca-state");
      const ul = mainEl.querySelector(".voca-results");
      if (state) state.textContent = r.totalCount > r.items.length ? `${r.items.length} / ${r.totalCount}` : String(r.items.length);
      if (ul) ul.innerHTML = r.items.length === 0 ? `<li class="empty">결과가 없습니다.</li>` : r.items.map(songRow).join("");
      const more = mainEl.querySelector(".voca-more");
      if (!more && ul) ul.insertAdjacentHTML("afterend", `<p class="voca-more"><a href="#/import?q=${encodeURIComponent(q)}">가져오기 화면에서 더 찾기 →</a></p>`);
    } catch (e) {
      if (disposed || seq !== vocaSeq) return;
      const state = mainEl.querySelector(".voca-state");
      if (state) state.textContent = `찾지 못했습니다: ${(e as Error).message}`;
    }
  }

  function render() {
    renderTree();
    renderMain();
  }

  async function reload() {
    const [t, f] = await Promise.all([api.texts(), libraryApi.folders()]);
    texts = t;
    tree = f.tree;
    if (view.kind === "folder" && !findNode(tree, view.path)) view = { kind: "folder", path: parentOf(view.path) };
    if (view.kind === "folder" && !findNode(tree, view.path)) view = { kind: "folder", path: "" };
    history.replaceState(null, "", viewHash(view));
    render();
  }

  /** 조작 하나: 실패하면 메시지, 성공하면 다시 읽는다. */
  async function act(fn: () => Promise<string>) {
    try {
      const done = await fn();
      await reload();
      say(done);
    } catch (e) {
      say((e as Error).message, true);
    }
  }

  // ── 조작 ──
  function newFolder(parent: string) {
    const name = prompt(`새 폴더 이름 (${parent === "" ? rootName : parent} 안)`)?.trim();
    if (!name) return;
    const path = joinPath(parent, name);
    void act(async () => {
      await libraryApi.createFolder(path);
      if (parent !== "") open.add(parent);
      saveJson(OPEN_KEY, [...open]);
      return `폴더를 만들었습니다: ${path}`;
    });
  }

  function move(kind: EntryKind, from: string, to: string) {
    if (from === to) return;
    void act(async () => {
      const r = await libraryApi.move(kind, from, to);
      if (kind === "folder") {
        // 펼침·선택 상태를 새 경로로
        const re = (p: string) => (p === from ? to : p.startsWith(`${from}/`) ? to + p.slice(from.length) : p);
        const moved = [...open].map(re);
        open.clear();
        for (const p of moved) open.add(p);
        if (parentOf(to) !== "") open.add(parentOf(to));
        saveJson(OPEN_KEY, [...open]);
        if (view.kind === "folder") view = { kind: "folder", path: re(view.path) };
      }
      return `옮겼습니다: ${from} → ${to}${r.records > 0 ? ` (기록 ${r.records}줄 이음)` : ""}`;
    });
  }

  function rename(kind: EntryKind, path: string) {
    const cur = baseOf(path);
    const shown = kind === "text" ? cur.replace(/\.txt$/, "") : cur;
    let name = prompt("새 이름", shown)?.trim();
    if (!name || name === shown) return;
    if (kind === "text" && !name.endsWith(".txt")) name += ".txt";
    move(kind, path, joinPath(parentOf(path), name));
  }

  function trash(kind: EntryKind, path: string) {
    const what = kind === "text" ? `글 '${path}'` : `폴더 '${path}'와 그 안의 글 전부`;
    if (!confirm(`${what}을(를) 휴지통으로 옮길까요? 기록은 남습니다.`)) return;
    void act(async () => {
      const r = await libraryApi.trash(kind, path);
      return `휴지통으로 옮겼습니다: ${path} (dataDir/${r.trashed})`;
    });
  }

  /** 끌어 놓기: 폴더 안으로 옮긴다. */
  function dropInto(target: string, data: string) {
    let e: { kind: EntryKind; path: string };
    try {
      e = JSON.parse(data) as { kind: EntryKind; path: string };
    } catch {
      return;
    }
    if (parentOf(e.path) === target) return;
    if (e.kind === "folder" && (target === e.path || target.startsWith(`${e.path}/`))) {
      say("폴더를 자기 안으로 옮길 수 없습니다", true);
      return;
    }
    move(e.kind, e.path, joinPath(target, baseOf(e.path)));
  }

  // ── 이벤트 (위임) ──
  root.querySelectorAll<HTMLButtonElement>(".input-toggle button").forEach((b) =>
    b.addEventListener("click", () => {
      setPreferredInput(b.dataset.input === "ime" ? "ime" : "romaji");
      root.querySelectorAll<HTMLButtonElement>(".input-toggle button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    }),
  );

  root.addEventListener("click", (ev) => {
    const t = ev.target as HTMLElement;
    if (t.closest("[data-lib-import]")) {
      transferEl.hidden = !transferEl.hidden;
      if (!transferEl.hidden) importForm.querySelector<HTMLInputElement>('input[name="zip"]')?.focus();
      return;
    }
    if (t.closest(".lib-import-cancel")) {
      transferEl.hidden = true;
      return;
    }
    const el = t.closest<HTMLElement>("[data-toggle],[data-go],[data-virtual],[data-folder-act],[data-act]");
    if (!el || !root.contains(el)) return;
    if (el.dataset.toggle !== undefined) {
      const p = el.dataset.toggle;
      if (open.has(p)) open.delete(p);
      else open.add(p);
      saveJson(OPEN_KEY, [...open]);
      renderTree();
    } else if (el.dataset.go !== undefined) {
      ev.preventDefault();
      const p = el.dataset.go;
      // 고른 폴더의 조상은 편다
      for (let a = parentOf(p); a !== ""; a = parentOf(a)) open.add(a);
      saveJson(OPEN_KEY, [...open]);
      setView({ kind: "folder", path: p });
    } else if (el.dataset.virtual === "recent" || el.dataset.virtual === "resume") {
      setView({ kind: el.dataset.virtual });
    } else if (el.dataset.folderAct !== undefined && view.kind === "folder") {
      const p = view.path;
      if (el.dataset.folderAct === "new") newFolder(p);
      else if (el.dataset.folderAct === "rename") rename("folder", p);
      else if (el.dataset.folderAct === "trash") trash("folder", p);
    } else if (el.dataset.act !== undefined) {
      const id = el.closest<HTMLElement>("li[data-id]")?.dataset.id;
      if (id === undefined) return;
      if (el.dataset.act === "rename") rename("text", id);
      else if (el.dataset.act === "trash") trash("text", id);
    }
  });

  root.addEventListener("dragstart", (ev) => {
    const t = ev.target as HTMLElement;
    const li = t.closest<HTMLElement>("li[data-id]");
    const folder = t.closest<HTMLElement>("[data-folder][draggable]");
    const entry = li?.dataset.id !== undefined ? { kind: "text", path: li.dataset.id } : folder ? { kind: "folder", path: folder.dataset.folder! } : null;
    if (!entry || !ev.dataTransfer) return;
    ev.dataTransfer.setData(DRAG_TYPE, JSON.stringify(entry));
    ev.dataTransfer.effectAllowed = "move";
  });
  const dropTarget = (ev: DragEvent) => {
    if (!ev.dataTransfer?.types.includes(DRAG_TYPE)) return null;
    return (ev.target as HTMLElement).closest<HTMLElement>("[data-folder]");
  };
  root.addEventListener("dragover", (ev) => {
    const t = dropTarget(ev);
    if (!t) return;
    ev.preventDefault();
    ev.dataTransfer!.dropEffect = "move";
    root.querySelectorAll(".drop-over").forEach((x) => x !== t && x.classList.remove("drop-over"));
    t.classList.add("drop-over");
  });
  root.addEventListener("dragleave", (ev) => {
    const t = dropTarget(ev);
    if (t && !t.contains(ev.relatedTarget as Node | null)) t.classList.remove("drop-over");
  });
  root.addEventListener("drop", (ev) => {
    const t = dropTarget(ev);
    root.querySelectorAll(".drop-over").forEach((x) => x.classList.remove("drop-over"));
    if (!t) return;
    ev.preventDefault();
    dropInto(t.dataset.folder!, ev.dataTransfer!.getData(DRAG_TYPE));
  });
  root.addEventListener("dragend", () => root.querySelectorAll(".drop-over").forEach((x) => x.classList.remove("drop-over")));

  searchEl.addEventListener("input", () => {
    query = searchEl.value.trim();
    clearTimeout(vocaTimer);
    renderMain();
    if (query !== "") {
      const q = query;
      vocaTimer = setTimeout(() => void searchVoca(q), 350);
    }
  });
  searchEl.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      searchEl.value = "";
      query = "";
      clearTimeout(vocaTimer);
      renderMain();
    } else if (ev.key === "Enter" && query !== "") {
      clearTimeout(vocaTimer);
      void searchVoca(query);
    }
  });

  importForm.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const fileInput = importForm.querySelector<HTMLInputElement>('input[name="zip"]')!;
    const overwrite = importForm.querySelector<HTMLInputElement>('input[name="overwrite"]')!.checked;
    const file = fileInput.files?.[0];
    if (!file) return say("ZIP 파일을 선택하세요.", true);
    const submitBtn = importForm.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    submitBtn.disabled = true;
    try {
      const r = await libraryApi.importZip(file, overwrite ? "overwrite" : "skip");
      transferEl.hidden = true;
      importForm.reset();
      await reload();
      const parts = [`추가 ${r.added}`, `덮어씀 ${r.updated}`, `건너뜀 ${r.skipped}`];
      if (r.editsImported > 0) parts.push(`읽기 편집 ${r.editsImported}`);
      if (r.userReadingsAdded + r.userReadingsUpdated > 0) parts.push(`사용자 사전 ${r.userReadingsAdded + r.userReadingsUpdated}`);
      say(`서재를 가져왔습니다 (${parts.join(" · ")})`);
    } catch (err) {
      say((err as Error).message, true);
    } finally {
      submitBtn.disabled = false;
    }
  });

  const initQ = new URLSearchParams(location.hash.split("?", 2)[1] ?? "");
  const createdId = initQ.get("created");
  if (createdId) {
    sayHtml(
      `저장했습니다: <code>${esc(createdId)}</code> <span class="links"><a class="primary" href="${practiceHref(createdId)}">바로 연습</a><a href="${readingHref(createdId)}">읽기 고치기</a></span>`,
    );
    history.replaceState(null, "", viewHash(view));
  } else if (folders0?.relinked.length) {
    say(`옮긴 글 ${folders0.relinked.length}개의 기록을 이었습니다.`);
  }
  if (!sameView(view, { kind: "folder", path: "" })) history.replaceState(null, "", viewHash(view));
  render();
  return () => {
    disposed = true;
    clearTimeout(vocaTimer);
  };
}
