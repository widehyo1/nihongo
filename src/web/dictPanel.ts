/**
 * 사전 패널 (docs/06 §4.4, §6.3, T14). 가나 입력표 패널(kana.ts)과 같은 자리(오른쪽에 겹쳐 열림)·모양.
 * - 표제어·읽기·품사 → 뜻 탭 일한·일일·일영. 일한이 없으면 글자마다 상용한자 훈음으로 보완(06 §6.3-3).
 * - 뜻풀이 속 단어도 눌러 이어 찾는다. 패널 안에 뒤로 가기가 있다(06 §6.3-2).
 * - 외부 사전은 새 창으로 열기만 한다. 내용을 가져오지 않는다(06 §6.3-4).
 * - [단어장에 넣기]는 'dict-add-vocab' CustomEvent(detail {key, word, reading, context, meaning?})를 낸다. 동작은 T17(vocab-api.ts).
 *   뜻풀이마다 [＋]를 누르면 그 뜻을 meaning으로 실어 넣는다. 없으면 서버가 사전 첫 뜻을 쓴다.
 * - 옆 패널(sidePanel.ts) 안에 들어갈 때는 class 'embedded'로 고정 위치를 풀고 머리의 닫기를 숨긴다.
 * 연습 중에는 열지 않는다(06 §9-1). 여는 쪽이 지킨다.
 */
import "./dictPanel.css";
import { DictMissingError, type DictEntry, type KanjiRow, type SourceInfo, type WordResult, dictApi, kankenLabel } from "./dict-api.ts";
import { DICT_INSTALL_SLOT, mountDictInstall } from "./dictInstall.ts";
import { esc, readingHref } from "./dom.ts";

/** 줄 주소(06 §5.2). text는 그 줄 글자열(단어장 문맥) */
export type DictContext = { textId: string; line: number; text?: string };
/** meaning: 사용자가 고른 뜻 한 줄(없으면 서버가 사전 첫 뜻) */
export type DictAddVocabDetail = { key: string; word: string; reading: string; context: DictContext | null; meaning?: string };

export type DictOpenOptions = { focus?: boolean };

export type DictPanel = {
  el: HTMLElement;
  /** 단어를 찾아 패널을 연다. reading은 kuromoji 읽기(있으면 뜻을 그 읽기로 거른다) */
  open(word: string, context?: DictContext, reading?: string | null, opts?: DictOpenOptions): void;
  close(): void;
  isOpen(): boolean;
};

export const DICT_ADD_VOCAB = "dict-add-vocab";

type Tab = "일한" | "일일" | "일영";
const TABS: Tab[] = ["일한", "일일", "일영"];
/** 뜻풀이에서 누를 수 없게 하는 품사(조사 등) */
const SKIP_POS = new Set(["助詞", "助動詞", "記号", "フィラー", "その他", "接頭詞"]);
const hasJa = (s: string) => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(s);

/** 외부 사전 주소 (06 §6.3-4) */
export function externalLinks(word: string): { label: string; url: string }[] {
  const w = encodeURIComponent(word);
  return [
    { label: "Weblio", url: `https://www.weblio.jp/content/${w}` },
    { label: "Weblio 일한", url: `https://kjjk.weblio.jp/content/${w}` },
    { label: "네이버", url: `https://ja.dict.naver.com/#/search?query=${w}` },
    { label: "コトバンク", url: `https://kotobank.jp/search?q=${w}` },
    { label: "위키낱말사전", url: `https://ko.wiktionary.org/wiki/${w}` },
    { label: "ウィクショナリー", url: `https://ja.wiktionary.org/wiki/${w}` },
  ];
}

const linksHtml = (word: string) =>
  `<nav class="dict-links" aria-label="외부 사전">${externalLinks(word)
    .map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.label)}</a>`)
    .join("")}</nav>`;

const kanjiHtml = (k: KanjiRow) => `
  <li class="dict-kanji">
    <a class="dict-kanji-char" href="#/kanji/${encodeURIComponent(k.char)}" lang="ja" title="한자 카드">${esc(k.char)}</a>
    <div>
      <b>${esc(k.hunum.join(" · "))}</b>${k.korean !== k.char ? ` <small>구자체 <span lang="ja">${esc(k.korean)}</span></small>` : ""}
      <div class="dict-onkun" lang="ja"><small>음</small> ${esc(k.on.join("、") || "—")} <small>훈</small> ${esc(k.kun.join("、") || "—")}</div>
      <small>${esc(kankenLabel(k.kanken))}${k.strokes ? ` · ${k.strokes}획` : ""}</small>
    </div>
  </li>`;

const sourceHtml = (s: SourceInfo) =>
  `<li>${s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.label)}</a>` : esc(s.label)} — ${esc(s.license)}</li>`;

export function createDictPanel(onClose: () => void = () => {}): DictPanel {
  const el = document.createElement("aside");
  el.className = "dict-panel";
  el.hidden = true;
  el.tabIndex = -1;
  el.setAttribute("aria-label", "사전");
  el.innerHTML = `
    <header>
      <button type="button" class="dict-back" aria-label="뒤로" title="뒤로" disabled>←</button>
      <b>사전</b><small>Esc로 닫기</small>
      <button type="button" class="dict-close" aria-label="닫기">×</button>
    </header>
    <form class="dict-search">
      <input name="q" lang="ja" autocomplete="off" aria-label="찾을 단어" placeholder="단어">
      <button type="submit">찾기</button>
    </form>
    <div class="dict-body"></div>`;
  const $ = <T extends Element>(s: string) => el.querySelector<T>(s)!;
  const body = $<HTMLDivElement>(".dict-body");
  const back = $<HTMLButtonElement>(".dict-back");
  const qInput = $<HTMLInputElement>(".dict-search input");

  type Item = { word: string; reading: string | null };
  const history: Item[] = [];
  let context: DictContext | null = null;
  let current: WordResult | null = null;
  let tab: Tab = "일한";
  let seq = 0;

  const close = () => {
    if (el.hidden) return;
    el.hidden = true;
    onClose();
  };

  async function show(item: Item) {
    const my = ++seq;
    back.disabled = history.length <= 1;
    qInput.value = item.word;
    current = null;
    body.innerHTML = `<p class="dict-head"><span class="dict-word" lang="ja">${esc(item.word)}</span></p><p><small>찾는 중…</small></p>`;
    let r: WordResult;
    try {
      r = await dictApi.word(item.word, item.reading);
    } catch (e) {
      if (my !== seq) return;
      const missing = e instanceof DictMissingError;
      body.innerHTML = `
        <p class="dict-head"><span class="dict-word" lang="ja">${esc(item.word)}</span></p>
        <p class="error">${esc((e as Error).message)}</p>${missing ? DICT_INSTALL_SLOT : ""}${linksHtml(item.word)}`;
      // 받고 나면 같은 단어를 다시 찾는다
      if (missing) mountDictInstall(body, () => void show(item));
      return;
    }
    if (my !== seq) return;
    current = r;
    const byKind = (k: Tab) => r.results.find((x) => x.source.kind === k);
    // 처음 보이는 탭: 일한 → 일일 → 일영 중 항목이 있는 것
    tab = TABS.find((k) => (byKind(k)?.entries.length ?? 0) > 0) ?? "일한";
    render();
  }

  function render() {
    const r = current;
    if (!r) return;
    const byKind = (k: Tab) => r.results.find((x) => x.source.kind === k);
    const first = r.results.flatMap((x) => x.entries)[0];
    const reading = r.reading ?? first?.reading ?? null;
    const shown = r.results.filter((x) => x.entries.length > 0).map((x) => x.source);
    if (r.kanji.length) shown.push(r.kanjiSource);
    const texts = r.texts.slice(0, 20);
    body.innerHTML = `
      <p class="dict-head">
        <span class="dict-word" lang="ja">${esc(r.word)}</span>
        ${reading ? `<span class="dict-reading" lang="ja">${esc(reading)}</span>` : ""}
        ${r.pos ? `<small class="dict-pos">${esc(r.pos)}</small>` : ""}
      </p>
      <div class="dict-actions">
        <button type="button" class="dict-add" ${r.key ? "" : 'disabled title="읽기를 몰라 넣을 수 없습니다"'}>단어장에 넣기</button>
        ${r.key ? `<small>뜻 옆 ＋를 누르면 그 뜻으로 넣습니다</small>` : ""}
      </div>
      <div class="dict-tabs" role="tablist">${TABS.map((k) => {
        const n = byKind(k)?.entries.length ?? 0;
        return `<button type="button" role="tab" data-tab="${k}" aria-selected="${k === tab}">${k} <small>${n}</small></button>`;
      }).join("")}</div>
      <div class="dict-tab" role="tabpanel">${tabHtml(r, tab)}</div>
      ${r.kanji.length ? `<h3>한자</h3><ul class="dict-kanji-list">${r.kanji.map(kanjiHtml).join("")}</ul>` : ""}
      <h3>이 단어가 나온 내 글</h3>
      ${
        texts.length
          ? `<ul class="dict-texts">${texts
              .map((t) => `<li><a href="${readingHref(t.id, t.lines[0] ?? 0)}">${esc(t.title)}</a> <small>${t.lines.length}줄</small></li>`)
              .join("")}</ul>`
          : `<p><small>${r.key ? "내 글에 나오지 않았습니다" : "읽기를 몰라 찾지 못했습니다"}</small></p>`
      }
      <h3>다른 사전</h3>
      ${linksHtml(r.word)}
      ${shown.length ? `<footer class="dict-sources"><small>출처</small><ul>${shown.map(sourceHtml).join("")}</ul></footer>` : ""}`;
    void linkSenses();
  }

  /** 지금 단어를 단어장에 넣을 수 있는지(읽기를 알아야 열쇠가 생긴다) */
  const canAdd = () => Boolean(current?.key);

  function addVocab(meaning?: string) {
    if (!current?.key) return;
    const reading = current.key.slice(current.key.indexOf("|") + 1);
    const detail: DictAddVocabDetail = { key: current.key, word: current.word, reading, context, ...(meaning ? { meaning } : {}) };
    el.dispatchEvent(new CustomEvent<DictAddVocabDetail>(DICT_ADD_VOCAB, { bubbles: true, detail }));
  }

  function entryHtml(e: DictEntry): string {
    return `
      <li class="dict-entry">
        <div><span lang="ja">${esc(e.word)}</span>${e.reading ? ` <span lang="ja">【${esc(e.reading)}】</span>` : ""}
          ${e.pos ? `<small>${esc(e.pos)}</small>` : ""}${e.match === "variant" ? ` <small>(送り仮名 변형)</small>` : ""}
          <a class="dict-src" href="${esc(e.url)}" target="_blank" rel="noopener noreferrer" title="원문">↗</a></div>
        <ol>${e.senses
          .map(
            (s) => `<li class="dict-sense-row"><span class="dict-sense">${esc(s)}</span>${
              canAdd() ? `<button type="button" class="dict-pick" data-meaning="${esc(s)}" title="이 뜻으로 단어장에 넣기" aria-label="이 뜻으로 단어장에 넣기">＋</button>` : ""
            }</li>`,
          )
          .join("")}</ol>
      </li>`;
  }

  function tabHtml(r: WordResult, k: Tab): string {
    const res = r.results.find((x) => x.source.kind === k);
    const entries = res?.entries ?? [];
    let out = "";
    if (k === "일한" && entries.length === 0) {
      // 훈음 보완 (06 §6.3-3)
      if (r.kanji.length) {
        out += `<p><small>일한 항목이 없어 글자마다 훈음을 보입니다</small></p>
          <p class="dict-hunum" lang="ja">${r.kanji.map((c) => `${esc(c.char)} <span lang="ko">${esc(c.hunum[0] ?? "")}</span>`).join(" + ")}</p>`;
      } else {
        out += `<p><small>일한 항목이 없습니다. 아래 네이버·Weblio 일한을 열어 보세요</small></p>`;
      }
      const ja = r.results.find((x) => x.source.kind === "일일")?.entries[0];
      if (ja) out += `<ul class="dict-entries">${entryHtml(ja)}</ul>`;
      return out;
    }
    if (!entries.length) return `<p><small>${esc(k)} 항목이 없습니다</small></p>`;
    return `<ul class="dict-entries">${entries.map(entryHtml).join("")}</ul>`;
  }

  /** 지금 탭의 일본어 뜻풀이를 단어로 나눠 누를 수 있게 한다 */
  async function linkSenses() {
    const my = seq;
    const nodes = [...body.querySelectorAll<HTMLElement>(".dict-tab .dict-sense")].filter((n) => hasJa(n.textContent ?? ""));
    if (!nodes.length) return;
    let tokens;
    try {
      tokens = (await dictApi.split(nodes.map((n) => n.textContent ?? ""))).tokens;
    } catch {
      return; // 이어 찾기는 덤이다
    }
    if (my !== seq) return;
    nodes.forEach((n, i) => {
      if (!n.isConnected) return;
      const chars = [...(n.textContent ?? "")];
      let html = "";
      let pos = 0;
      for (const t of tokens[i] ?? []) {
        if (SKIP_POS.has(t.pos) || !hasJa(t.surface)) continue;
        html += esc(chars.slice(pos, t.start).join(""));
        html += `<button type="button" class="dict-link" lang="ja" data-word="${esc(t.basic)}" data-reading="${esc(t.reading)}">${esc(chars.slice(t.start, t.end).join(""))}</button>`;
        pos = t.end;
      }
      html += esc(chars.slice(pos).join(""));
      n.innerHTML = html;
    });
  }

  function go(item: Item) {
    history.push(item);
    void show(item);
  }

  body.addEventListener("click", (e) => {
    const t = e.target as Element;
    const tabBtn = t.closest<HTMLElement>("[data-tab]");
    if (tabBtn && current) {
      tab = tabBtn.dataset.tab as Tab;
      render();
      return;
    }
    const link = t.closest<HTMLElement>(".dict-link");
    if (link) {
      go({ word: link.dataset.word!, reading: link.dataset.reading || null });
      return;
    }
    const pick = t.closest<HTMLElement>(".dict-pick");
    if (pick) {
      addVocab(pick.dataset.meaning);
      return;
    }
    if (t.closest(".dict-add")) addVocab();
  });
  back.addEventListener("click", () => {
    if (history.length <= 1) return;
    history.pop();
    void show(history.at(-1)!);
  });
  $(".dict-close").addEventListener("click", (e) => {
    e.stopPropagation();
    close();
  });
  $<HTMLFormElement>(".dict-search").addEventListener("submit", (e) => {
    e.preventDefault();
    const w = qInput.value.trim();
    if (w) go({ word: w, reading: null });
  });
  el.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !e.isComposing) {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  });

  return {
    el,
    open(word, ctx, reading, opts) {
      context = ctx ?? null;
      history.length = 0;
      el.hidden = false;
      const shouldFocus = opts?.focus !== false;
      if (word) {
        go({ word, reading: reading ?? null });
        if (shouldFocus) el.focus({ preventScroll: true });
      } else {
        // 빈 사전: 검색 칸만 (옆 패널의 사전 탭을 처음 열 때)
        seq++;
        current = null;
        back.disabled = true;
        qInput.value = "";
        body.innerHTML = `<p><small>단어를 입력하거나, 글에서 단어를 누르세요</small></p>`;
        if (shouldFocus) qInput.focus({ preventScroll: true });
      }
    },
    close,
    isOpen: () => !el.hidden,
  };
}
