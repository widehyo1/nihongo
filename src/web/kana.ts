/**
 * 가나 입력표 (public/kana-input.html).
 * - #/kana: 화면 전체로 본다.
 * - 연습·읽기·단어장·한자 화면: 옆 패널(sidePanel.ts)의 '가나 입력표' 탭.
 */
export const KANA_URL = "./kana-input.html";

export async function showKana(root: HTMLElement): Promise<() => void> {
  root.innerHTML = `
    <section class="kana-page">
      <header><a href="#/">← 목록</a><h1>가나 입력표</h1></header>
      <iframe class="kana-frame" src="${KANA_URL}" title="가나 입력표"></iframe>
    </section>`;
  return () => {};
}
