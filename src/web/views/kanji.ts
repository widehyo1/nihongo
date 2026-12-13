/**
 * 한자 화면 (docs/05 §3.2, docs/06 §10 T15).
 * - #/kanji?by=kanken&tab=10 격자: 한검 급수(또는 학년 ?by=grade) 탭, 칸 색 = 숙련도(T16 카드가 없으면 회색).
 * - #/kanji/<字> 카드: 훈음, 음·훈, 획수, 급수, 구자체, 단어 목록, 내 글에서 나온 문장(그 글 읽기 화면의 그 줄로).
 * 사전이 없으면 가져오기 명령을 보인다(05 §2.4).
 */
import "./kanji.css";
import { DictMissingError, type KanjiSummary, type SourceInfo, dictApi, gradeLabel, kankenLabel } from "../dict-api.ts";
import { DICT_INSTALL_SLOT, KANJI_IMPORT_SLOT, mountDictInstall, mountKanjiImport } from "../dictInstall.ts";
import { createSidePanel } from "../sidePanel.ts";
import { esc, readingHref } from "../dom.ts";

type By = "kanken" | "grade";

function failHtml(e: unknown): string {
  if (e instanceof DictMissingError) {
    return `<p class="error">${esc(e.message)}</p>${DICT_INSTALL_SLOT}${KANJI_IMPORT_SLOT}`;
  }
  return `<p class="error">${esc((e as Error).message)}</p>`;
}

/** 숙련도 0..1 → 칸 색. 카드가 없으면(null) 회색 */
function masteryStyle(m: number | null): string {
  if (m === null) return "";
  const pct = Math.round(15 + m * 70);
  return ` style="background: color-mix(in srgb, var(--accent) ${pct}%, var(--panel))"`;
}
const masteryTitle = (m: number | null) => (m === null ? "카드 없음" : `숙련도 ${Math.round(m * 100)}%`);

const sourceLine = (s: SourceInfo) => `<small class="kanji-source">출처: ${esc(s.label)} — ${esc(s.license)}</small>`;

export async function show(root: HTMLElement, query: URLSearchParams, rest = ""): Promise<() => void> {
  const char = [...rest][0];
  return char ? showCard(root, char) : showGrid(root, query);
}

async function showGrid(root: HTMLElement, query: URLSearchParams): Promise<() => void> {
  root.innerHTML = `<section class="kanji-page"><h1>한자</h1><p><small>불러오는 중…</small></p></section>`;
  let data;
  try {
    data = await dictApi.kanjiList();
  } catch (e) {
    root.innerHTML = `<section class="kanji-page"><h1>한자</h1>${failHtml(e)}</section>`;
    const stopDict = mountDictInstall(root, () => location.reload());
    const stopKanji = mountKanjiImport(root, () => location.reload());
    return () => {
      stopDict();
      stopKanji();
    };
  }
  const by: By = query.get("by") === "grade" ? "grade" : "kanken";
  const val = (k: KanjiSummary) => (by === "kanken" ? k.kanken : k.grade);
  // 탭: 한검은 10급부터, 학년은 1학년부터
  const groups = [...new Set(data.kanji.map(val))].sort((a, b) =>
    a === null ? 1 : b === null ? -1 : by === "kanken" ? b - a : a - b,
  );
  const label = (v: number | null) => (by === "kanken" ? kankenLabel(v) : gradeLabel(v));
  const tabQ = query.get("tab");
  const cur = groups.find((g) => String(g) === tabQ) ?? groups[0] ?? null;
  const cells = data.kanji.filter((k) => val(k) === cur);
  const carded = data.kanji.filter((k) => k.mastery !== null).length;
  const href = (b: By, t?: number | null) => `#/kanji?by=${b}${t !== undefined ? `&tab=${t}` : ""}`;
  if (data.kanji.length === 0) {
    // 내려받는 사전에는 상용한자 표가 들어 있지 않다(배포 허락이 없는 개인 자료, docs/05 §2.1)
    root.innerHTML = `<section class="kanji-page"><h1>한자</h1>
      <p>상용한자 표가 없습니다. 이 표는 배포할 수 없는 자료라 사전 내려받기에 들어 있지 않습니다.</p>
      ${KANJI_IMPORT_SLOT}
      <p><small>명령으로 넣을 때: <code>npm run import:dict -- --kanji &lt;zip 파일&gt;</code></small></p></section>`;
    return mountKanjiImport(root, () => {
      void showGrid(root, query);
    });
  }

  root.innerHTML = `
    <section class="kanji-page">
      <header class="kanji-head">
        <h1>한자</h1>
        <small>상용한자 ${data.kanji.length}자 · 카드 있는 글자 ${carded}자</small>
        <a class="kanji-study" href="#/study?deck=due">오늘 복습</a>
        ${cur !== null ? `<a class="kanji-study" href="#/study?deck=${encodeURIComponent(`${by}:${cur}`)}">${esc(label(cur))} 배우기</a>` : ""}
      </header>
      <nav class="kanji-by">
        <a href="${href("kanken")}" aria-current="${by === "kanken"}">한검 급수</a>
        <a href="${href("grade")}" aria-current="${by === "grade"}">학년</a>
      </nav>
      <nav class="kanji-tabs">${groups
        .map((g) => {
          const n = data.kanji.filter((k) => val(k) === g).length;
          return `<a href="${href(by, g)}" aria-current="${g === cur}">${esc(label(g))} <small>${n}</small></a>`;
        })
        .join("")}</nav>
      <div class="kanji-grid" lang="ja">${cells
        .map(
          (k) =>
            `<a class="kanji-cell${k.mastery === null ? " none" : ""}" href="#/kanji/${encodeURIComponent(k.char)}"${masteryStyle(k.mastery)} title="${esc(`${k.hunum.join(" · ")} — ${masteryTitle(k.mastery)}`)}">${esc(k.char)}</a>`,
        )
        .join("")}</div>
      <p class="kanji-legend"><small><span class="kanji-cell none">字</span> 카드 없음 <span class="kanji-cell"${masteryStyle(0)}>字</span> 새 카드 <span class="kanji-cell"${masteryStyle(1)}>字</span> 익힘</small></p>
      ${sourceLine(data.source)}
    </section>`;
  // 오늘 복습할 카드 수(T18 due 덱). 못 받아도 링크는 그대로 쓴다
  void fetch("/api/study/due?deck=due&n=1000")
    .then((r) => (r.ok ? (r.json() as Promise<{ cards: unknown[] }>) : null))
    .then((r) => {
      const a = root.querySelector(".kanji-study");
      if (r && a?.isConnected) a.textContent = `오늘 복습 ${r.cards.length}`;
    })
    .catch(() => {});
  return () => {};
}

async function showCard(root: HTMLElement, char: string): Promise<() => void> {
  root.innerHTML = `<section class="kanji-page"><p><a href="#/kanji">← 한자 격자</a></p><p><small>불러오는 중…</small></p></section>`;
  let card;
  try {
    card = await dictApi.kanji(char);
  } catch (e) {
    root.innerHTML = `<section class="kanji-page"><p><a href="#/kanji">← 한자 격자</a></p><h1 lang="ja">${esc(char)}</h1>${failHtml(e)}</section>`;
    const stopDict = mountDictInstall(root, () => location.reload());
    const stopKanji = mountKanjiImport(root, () => location.reload());
    return () => {
      stopDict();
      stopKanji();
    };
  }
  const k = card.kanji;
  const back = k.kanken !== null ? `#/kanji?by=kanken&tab=${k.kanken}` : "#/kanji";
  root.innerHTML = `
    <section class="kanji-page kanji-card">
      <p><a href="${back}">← ${esc(kankenLabel(k.kanken))} 격자</a></p>
      <div class="kanji-main">
        <div class="kanji-big" lang="ja">${esc(k.char)}</div>
        <dl>
          <dt>훈음</dt><dd class="kanji-hunum">${esc(k.hunum.join(" · ") || "—")}</dd>
          <dt>음</dt><dd lang="ja">${esc(k.on.join("、") || "—")}</dd>
          <dt>훈</dt><dd lang="ja">${esc(k.kun.join("、") || "—")}</dd>
          <dt>획수</dt><dd>${k.strokes ?? "—"}</dd>
          <dt>급수</dt><dd>한검 ${esc(kankenLabel(k.kanken))} · ${esc(gradeLabel(k.grade))}</dd>
          <dt>구자체</dt><dd lang="ja">${k.korean !== k.char ? esc(k.korean) : "같음"}</dd>
          <dt>숙련도</dt><dd>${esc(masteryTitle(card.mastery))}</dd>
        </dl>
      </div>
      <h2>단어</h2>
      ${
        card.words.length
          ? `<ul class="kanji-words">${card.words
              .map(
                (w) =>
                  `<li><button type="button" class="kanji-word" data-word="${esc(w.word)}" data-reading="${esc(w.reading ?? "")}" lang="ja">${esc(w.word)}</button>${w.reading ? ` <span lang="ja">${esc(w.reading)}</span>` : ""} <small>${esc(w.senses[0] ?? "")}</small></li>`,
              )
              .join("")}</ul>`
          : `<p><small>단어가 없습니다</small></p>`
      }
      <h2>내 글에서 나온 문장</h2>
      ${
        card.sentences.length
          ? `<ul class="kanji-sentences">${card.sentences
              .map(
                (s) =>
                  `<li><a href="${readingHref(s.id, s.line)}"><span lang="ja">${esc(s.text).replaceAll(esc(k.char), `<mark>${esc(k.char)}</mark>`)}</span></a> <small>${esc(s.title)} · ${s.line + 1}줄</small></li>`,
              )
              .join("")}</ul>`
          : `<p><small>내 글에 나오지 않았습니다</small></p>`
      }
      ${sourceLine(card.source)}<br>${card.words.length ? sourceLine(card.wordsSource) : ""}
    </section>`;

  // 단어를 누르면 사전 패널(06 §4.4)
  const dict = createSidePanel();
  document.body.append(dict.el);
  const onClick = (e: Event) => {
    const b = (e.target as Element).closest<HTMLElement>(".kanji-word");
    if (b) dict.open(b.dataset.word!, undefined, b.dataset.reading || null);
  };
  root.addEventListener("click", onClick);
  return () => {
    root.removeEventListener("click", onClick);
    dict.el.remove();
  };
}
