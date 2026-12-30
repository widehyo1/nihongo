/**
 * 새 글 작성 화면 (#/new?f=<폴더>).
 * 서재의 아무 폴더에서나 임의의 일본어 글을 작성·미리보기(자동 요미가나·줄번호 점프)·저장한다.
 */
import { convertParenReadings, findParenReadings } from "../core/lyrics.ts";
import { api } from "./api.ts";
import { esc } from "./dom.ts";
import { type FolderNode, libraryApi, parentOf } from "./library-api.ts";
import { createPreviewRenderer, setupNumberedTextarea } from "./preview.ts";

const FS_RE = /[/\\:*?"<>|]/g;
const FS_MAP: Record<string, string> = { "/": "／", "\\": "＼", ":": "：", "*": "＊", "?": "？", '"': "＂", "<": "＜", ">": "＞", "|": "｜" };
const safeSeg = (s: string) => s.trim().replace(FS_RE, (c) => FS_MAP[c]!).replace(/^\.+/, "").trim();
const defaultFileName = (title: string) => {
  const s = safeSeg(title.replace(/\.txt$/i, ""));
  return s ? `${s}.txt` : "";
};

function flattenFolders(n: FolderNode, out: string[] = []): string[] {
  if (n.path !== "") out.push(n.path);
  for (const c of n.children) flattenFolders(c, out);
  return out;
}

export async function showNewText(root: HTMLElement, query: URLSearchParams): Promise<() => void> {
  const initialFolder = (query.get("f") ?? "").trim();
  const [foldersRes, textsRes] = await Promise.all([
    libraryApi.folders().catch(() => null),
    api.texts().catch(() => []),
  ]);
  const folders = foldersRes ? flattenFolders(foldersRes.tree) : [];
  const textIds = new Set(textsRes.map((t) => t.id));
  const backHref = initialFolder ? `#/?f=${encodeURIComponent(initialFolder)}` : "#/";

  root.innerHTML = `
    <section class="reading new-text">
      <header>
        <h1>새 글 쓰기</h1>
        <a href="${backHref}">← 서재</a>
      </header>
      <div class="new-meta">
        <label>폴더 <input name="folder" value="${esc(initialFolder)}" list="new-folders" placeholder="(맨 위)"></label>
        <label>제목 <input name="title" placeholder="제목 (예: 今日のニュース)" autocomplete="off"></label>
        <label>파일 이름 <input name="name" placeholder="제목에서 자동 생성(.txt)" autocomplete="off"></label>
        <datalist id="new-folders">${folders.map((f) => `<option value="${esc(f)}">`).join("")}</datalist>
      </div>
      <p class="new-target"></p>
      <div class="raw-editor">
        <div class="raw-bar">
          <button type="button" class="raw-save primary">저장</button>
          <a class="btn-link" href="${backHref}">취소</a>
          <button type="button" class="raw-convert" hidden></button>
          <small class="raw-hint">루비 표기: 漢字＜かんじ＞ · ｜기준＜읽기＞ (Ctrl+S 저장)</small>
          <span class="raw-msg" role="status"></span>
        </div>
        <div class="raw-cols">
          <div class="raw-col">
            <h3>앱에서 보일 모양 <small class="pv-legend"><span class="seg auto">자동</span> <span class="seg file">본문 루비</span> <span class="seg unread">읽기 없음</span></small></h3>
            <div class="raw-olines"></div>
          </div>
          <div class="raw-col">
            <h3>원문</h3>
            <div class="ta-wrap raw-ta-wrap">
              <div class="ta-gutter" aria-hidden="true"></div>
              <textarea class="raw-ta" aria-label="원문" lang="ja" spellcheck="false" placeholder="일본어 본문을 입력하거나 붙여 넣으세요."></textarea>
            </div>
          </div>
        </div>
      </div>
    </section>`;

  const $ = <T extends Element>(q: string) => root.querySelector<T>(q)!;
  const folderInput = $<HTMLInputElement>('input[name="folder"]');
  const titleInput = $<HTMLInputElement>('input[name="title"]');
  const nameInput = $<HTMLInputElement>('input[name="name"]');
  const targetEl = $<HTMLElement>(".new-target");
  const saveBtn = $<HTMLButtonElement>(".raw-save");
  const convertBtn = $<HTMLButtonElement>(".raw-convert");
  const msgEl = $<HTMLElement>(".raw-msg");
  const olinesEl = $<HTMLDivElement>(".raw-olines");
  const taWrap = $<HTMLDivElement>(".raw-ta-wrap");
  const ta = $<HTMLTextAreaElement>(".raw-ta");
  const taCtrl = setupNumberedTextarea(taWrap);
  const preview = createPreviewRenderer(() => olinesEl);

  let nameTouched = false;

  function previewId(): string {
    const folder = folderInput.value
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean)
      .join("/");
    const rawName = nameInput.value.trim() || defaultFileName(titleInput.value);
    if (!rawName) return "";
    const file = rawName.endsWith(".txt") ? rawName : `${rawName}.txt`;
    return folder ? `${folder}/${file}` : file;
  }

  function refreshTarget() {
    const id = previewId();
    if (!id) {
      targetEl.innerHTML = `<small>저장 위치: 제목이나 파일 이름을 입력하면 결정됩니다.</small>`;
      return;
    }
    const dup = textIds.has(id) ? ` <span class="error">같은 이름의 글이 이미 있습니다.</span>` : "";
    targetEl.innerHTML = `<small>저장 위치: <code>${esc(id)}</code>${dup}</small>`;
  }

  function syncPreview(immediate = false) {
    const raw = ta.value;
    const title = titleInput.value.trim();
    const hasHeading = /^#\s+/.test(raw.trimStart());
    const text = title !== "" && !hasHeading ? `# ${title}\n${raw}` : raw;
    const skipTitleNum = title !== "" && !hasHeading;
    preview.update(text, { immediate, skipLeadingTitleNumber: skipTitleNum });

    const pts = findParenReadings(raw).length;
    convertBtn.hidden = pts === 0;
    if (pts > 0) convertBtn.textContent = `괄호 읽기 → ＜＞ (${pts}곳)`;
  }

  async function save() {
    saveBtn.disabled = true;
    msgEl.textContent = "";
    msgEl.className = "raw-msg";
    try {
      const out = await api.createTextRaw({
        folder: folderInput.value.trim(),
        title: titleInput.value.trim(),
        name: nameInput.value.trim() || undefined,
        raw: ta.value,
      });
      const savedFolder = parentOf(out.id);
      const q = new URLSearchParams();
      if (savedFolder !== "") q.set("f", savedFolder);
      q.set("created", out.id);
      location.hash = `#/?${q.toString()}`;
    } catch (err) {
      saveBtn.disabled = false;
      msgEl.textContent = (err as Error).message;
      msgEl.className = "raw-msg error";
    }
  }

  titleInput.addEventListener("input", () => {
    if (!nameTouched) nameInput.value = defaultFileName(titleInput.value);
    refreshTarget();
    syncPreview(false);
  });
  nameInput.addEventListener("input", () => {
    nameTouched = nameInput.value.trim() !== "";
    refreshTarget();
  });
  folderInput.addEventListener("input", refreshTarget);

  convertBtn.addEventListener("click", () => {
    ta.value = convertParenReadings(ta.value);
    taCtrl.sync();
    syncPreview(true);
    ta.focus();
  });

  olinesEl.addEventListener("click", (e) => {
    const btn = (e.target as Element).closest<HTMLButtonElement>(".ol-ln[data-display-line]");
    if (!btn) return;
    taCtrl.scrollToLine(Number(btn.dataset.displayLine));
  });

  ta.addEventListener("input", () => syncPreview(false));
  ta.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void save();
    }
  });
  saveBtn.addEventListener("click", () => void save());

  refreshTarget();
  syncPreview(true);
  titleInput.focus();

  return () => {
    preview.cancel();
  };
}
