/** 글 목록 화면 (docs/02 §5.1, docs/03 M5). */
import { type TextEntry, api } from "./api.ts";
import { esc, practiceHref, preferredInput, readingHref, setPreferredInput } from "./dom.ts";

function item(t: TextEntry): string {
  if (t.error) return `<li class="error">${esc(t.title)} <small>${esc(t.error)}</small></li>`;
  const meta = [`${t.chars.toLocaleString()}字`, `${t.lines}行`];
  if (t.best) meta.push(`최고 ${Math.round(t.best.kpm)}타/분 · ${t.best.accuracy.toFixed(1)}%`);
  if (t.plays) meta.push(`${t.plays}회`);
  const resume =
    t.resumeLine !== undefined
      ? `<a class="resume" href="${practiceHref(t.id, "free", t.resumeLine, t.resumeSeg ?? 0)}">이어서 ${t.resumeLine + 1}행${t.resumeSeg ? " 중간" : ""}부터</a>`
      : "";
  return `<li data-id="${esc(t.id)}">
      <a class="start" href="${practiceHref(t.id)}">${esc(t.title)}</a>
      <small class="meta">${meta.map(esc).join(" · ")}</small>
      <span class="actions">${resume}<a class="test" href="${practiceHref(t.id, "test")}">検定 5分</a><a class="reading-link" href="${readingHref(t.id)}">읽기</a></span>
    </li>`;
}

export async function showList(root: HTMLElement): Promise<() => void> {
  const [config, texts] = await Promise.all([api.config(), api.texts()]);
  const groups = new Map<string, TextEntry[]>();
  for (const t of texts) {
    const g = groups.get(t.group) ?? [];
    g.push(t);
    groups.set(t.group, g);
  }
  const body = [...groups.entries()]
    .map(([g, ts]) => `${g ? `<h2>${esc(g)}/</h2>` : ""}<ul>${ts.map(item).join("")}</ul>`)
    .join("");
  root.innerHTML = `
    <section class="list">
      <header>
        <h1>長文練習</h1>
        <span class="input-toggle" role="group" aria-label="입력 방식">입력:
          ${(["romaji", "ime"] as const)
            .map((m) => `<button data-input="${m}" aria-pressed="${(preferredInput() ?? config.inputMode) === m}">${m === "romaji" ? "로마자" : "IME"}</button>`)
            .join("")}
        </span>
        <small>texts: ${esc(config.textsDir)}</small>
        <a class="settings-link" href="#/settings">설정</a>
        <a class="kana-link" href="#/kana">가나 입력표</a>
      </header>
      ${texts.length === 0 ? `<p>글이 없습니다. ${esc(config.textsDir)}에 .txt 파일을 넣으세요.</p>` : body}
    </section>`;
  root.querySelectorAll<HTMLButtonElement>(".input-toggle button").forEach((b) =>
    b.addEventListener("click", () => {
      setPreferredInput(b.dataset.input === "ime" ? "ime" : "romaji");
      root.querySelectorAll<HTMLButtonElement>(".input-toggle button").forEach((x) =>
        x.setAttribute("aria-pressed", String(x === b)),
      );
    }),
  );
  return () => {};
}
