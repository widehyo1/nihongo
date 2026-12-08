/**
 * 단어장 화면 (docs/06 §4.5, T17).
 * - #/vocab?text=<글id>&tag=<태그> 목록: 단어, 읽기, 고른 뜻 한 줄, 나온 글 수, 숙련도. 글별·태그별로 거른다.
 * - #/vocab/<기본형|읽기> 단어: 뜻·태그 고치기, 나온 문장(누르면 그 글 읽기 화면의 그 줄로), 사전 패널, 빼기.
 * - 복습은 학습 화면(05)의 vocab 덱으로 간다: #/study?deck=vocab
 */
import "./vocab.css";
import { DICT_ADD_VOCAB } from "../dictPanel.ts";
import { createSidePanel } from "../sidePanel.ts";
import { esc, readingHref } from "../dom.ts";
import { type VocabItem, type VocabSentence, handleAddVocab, toast, vocabApi } from "../vocab-api.ts";

const STUDY_HREF = "#/study?deck=vocab";
const wordHref = (key: string) => `#/vocab/${encodeURIComponent(key)}`;

function listHref(text: string | null, tag: string | null): string {
  const p = new URLSearchParams();
  if (text) p.set("text", text);
  if (tag) p.set("tag", tag);
  const s = p.toString();
  return `#/vocab${s ? `?${s}` : ""}`;
}

/** 숙련도 막대. 카드가 없으면(null) — */
function masteryHtml(m: number | null): string {
  if (m === null) return `<span class="vocab-none">—</span>`;
  const pct = Math.round(m * 100);
  return `<span class="vocab-meter" title="숙련도 ${pct}%"><span style="width:${pct}%"></span></span> <small>${pct}%</small>`;
}

const dueHtml = (w: VocabItem) => (w.due ? ` <span class="vocab-due-badge" title="지금 복습할 카드가 있습니다">복습</span>` : "");

export async function show(root: HTMLElement, query: URLSearchParams, rest = ""): Promise<() => void> {
  return rest ? showWord(root, rest) : showList(root, query);
}

async function showList(root: HTMLElement, query: URLSearchParams): Promise<() => void> {
  const text = query.get("text");
  const tag = query.get("tag");
  root.innerHTML = `<section class="vocab-page"><h1>단어장</h1><p><small>불러오는 중…</small></p></section>`;
  let data;
  try {
    data = await vocabApi.list({ text, tag });
  } catch (e) {
    root.innerHTML = `<section class="vocab-page"><h1>단어장</h1><p class="error">${esc((e as Error).message)}</p></section>`;
    return () => {};
  }
  const dueCount = data.words.filter((w) => w.due).length;
  const filtered = Boolean(text || tag);
  const textOpts = data.texts
    .slice()
    .sort((a, b) => a.title.localeCompare(b.title, "ja"))
    .map((t) => `<option value="${esc(t.id)}"${t.id === text ? " selected" : ""}>${esc(t.title)} (${t.count})</option>`)
    .join("");
  const tagOpts = data.tags.map((t) => `<option value="${esc(t)}"${t === tag ? " selected" : ""}>${esc(t)}</option>`).join("");

  const rows = data.words
    .map(
      (w) => `
      <tr data-key="${esc(w.key)}">
        <td class="vocab-word" lang="ja"><a href="${wordHref(w.key)}">${esc(w.word)}</a>${dueHtml(w)}</td>
        <td class="vocab-reading" lang="ja">${esc(w.reading)}</td>
        <td class="vocab-meaning">${esc(w.meaning) || `<span class="vocab-none">—</span>`}${w.tags.length ? ` ${w.tags.map((t) => `<span class="vocab-tag">${esc(t)}</span>`).join("")}` : ""}</td>
        <td class="vocab-num">${w.texts}</td>
        <td class="vocab-mastery">${masteryHtml(w.mastery)}</td>
      </tr>`,
    )
    .join("");

  root.innerHTML = `
    <section class="vocab-page">
      <header class="vocab-head">
        <h1>단어장</h1><small>${data.words.length}개${filtered ? " (거름)" : ""}</small>
        <a class="vocab-study button" href="${STUDY_HREF}">복습 시작${dueCount ? ` <small>${dueCount}</small>` : ""}</a>
      </header>
      <form class="vocab-filter">
        <label>글 <select name="text"><option value="">전체</option>${textOpts}</select></label>
        <label>태그 <select name="tag"><option value="">전체</option>${tagOpts}</select></label>
        ${filtered ? `<a href="#/vocab">거르기 풀기</a>` : ""}
      </form>
      ${
        data.words.length
          ? `<table class="vocab-table">
              <thead><tr><th>단어</th><th>읽기</th><th>뜻</th><th title="이 단어가 나온 내 글 수">나온 글</th><th>숙련도</th></tr></thead>
              <tbody>${rows}</tbody>
            </table>`
          : filtered
            ? `<p>조건에 맞는 단어가 없습니다.</p>`
            : `<p>단어장이 비었습니다. 읽기 화면에서 단어를 고르고 사전 패널(D 또는 [사전])의 [단어장에 넣기]를 누르세요.</p>`
      }
    </section>`;

  const form = root.querySelector<HTMLFormElement>(".vocab-filter")!;
  form.addEventListener("change", () => {
    const fd = new FormData(form);
    location.hash = listHref((fd.get("text") as string) || null, (fd.get("tag") as string) || null);
  });
  // 줄 아무 곳이나 눌러도 단어를 연다
  root.querySelector(".vocab-table")?.addEventListener("click", (e) => {
    const t = e.target as Element;
    if (t.closest("a")) return;
    const tr = t.closest<HTMLElement>("tr[data-key]");
    if (tr) location.hash = wordHref(tr.dataset.key!);
  });
  return () => {};
}

/** 문장 속 단어 표면형에 표시 */
function sentenceHtml(s: VocabSentence, word: string): string {
  const marks = [...new Set([...s.surfaces, word])].filter(Boolean).sort((a, b) => b.length - a.length);
  let html = esc(s.text);
  if (marks.length) {
    const re = new RegExp(marks.map((m) => esc(m).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g");
    html = html.replace(re, (m) => `<mark>${m}</mark>`);
  }
  return html;
}

async function showWord(root: HTMLElement, key: string): Promise<() => void> {
  root.innerHTML = `<section class="vocab-page"><p><a href="#/vocab">← 단어장</a></p><p><small>불러오는 중…</small></p></section>`;
  const dict = createSidePanel();
  document.body.append(dict.el);
  const cleanup = () => dict.el.remove();
  dict.el.addEventListener(DICT_ADD_VOCAB, (e) => {
    void handleAddVocab(e).then((w) => {
      if (w && w.key === key) void render();
    });
  });

  async function render() {
    let data;
    try {
      data = await vocabApi.word(key);
    } catch (e) {
      root.innerHTML = `<section class="vocab-page"><p><a href="#/vocab">← 단어장</a></p><p class="error">${esc((e as Error).message)}</p></section>`;
      return;
    }
    const w = data.word;
    const sentences = data.sentences;
    root.innerHTML = `
      <section class="vocab-page">
        <p><a href="#/vocab">← 단어장</a></p>
        <div class="vocab-main">
          <div>
            <div class="vocab-big" lang="ja">${esc(w.word)}</div>
            <div class="vocab-big-reading" lang="ja">${esc(w.reading)}</div>
          </div>
          <dl>
            <dt>숙련도</dt><dd>${masteryHtml(w.mastery)}${dueHtml(w)}</dd>
            <dt>나온 글</dt><dd>${w.texts}개</dd>
            <dt>넣은 날</dt><dd>${esc(new Date(w.added).toLocaleDateString())}</dd>
          </dl>
          <div class="vocab-actions">
            <a class="button" href="${STUDY_HREF}">복습 시작</a>
            <button type="button" class="vocab-dict">사전</button>
            <button type="button" class="vocab-remove">단어장에서 빼기</button>
          </div>
        </div>
        <form class="vocab-edit">
          <label>뜻 <input name="meaning" value="${esc(w.meaning)}" maxlength="200" autocomplete="off" placeholder="내가 고른 뜻 한 줄"></label>
          <label>태그 <input name="tags" value="${esc(w.tags.join(" "))}" autocomplete="off" placeholder="공백으로 나눔"></label>
          <button type="submit">저장</button>
        </form>
        <h2>나온 문장 <small>${sentences.length}</small></h2>
        ${
          sentences.length
            ? `<ul class="vocab-sentences">${sentences
                .map(
                  (s) => `
                <li><a href="${readingHref(s.id, s.line)}">
                  <span class="vocab-sentence" lang="ja">${sentenceHtml(s, w.word)}</span>
                  <small>${esc(s.title)} · ${s.line + 1}줄${s.saved ? " · 넣은 곳" : ""}</small>
                </a></li>`,
                )
                .join("")}</ul>`
            : `<p><small>내 글에서 찾지 못했습니다</small></p>`
        }
      </section>`;

    const form = root.querySelector<HTMLFormElement>(".vocab-edit")!;
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const tags = String(fd.get("tags") ?? "").split(/[\s,]+/).filter(Boolean);
      try {
        await vocabApi.update(key, { meaning: String(fd.get("meaning") ?? ""), tags });
        toast("저장했습니다");
        void render();
      } catch (err) {
        toast((err as Error).message, true);
      }
    });
    root.querySelector(".vocab-dict")!.addEventListener("click", () => {
      const first = w.contexts[0];
      dict.open(w.word, first ? { textId: first.textId, line: first.line, text: first.text } : undefined, w.reading);
    });
    root.querySelector(".vocab-remove")!.addEventListener("click", async () => {
      if (!confirm(`「${w.word}」를 단어장에서 뺄까요? 복습 기록은 남습니다.`)) return;
      try {
        await vocabApi.remove(key);
        location.hash = "#/vocab";
      } catch (err) {
        toast((err as Error).message, true);
      }
    });
  }

  await render();
  return cleanup;
}
