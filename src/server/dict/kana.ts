/** 사전 열쇠에 쓰는 가나 도우미 (docs/06 §5.2 단어 열쇠, §6). */

const KATA = /[ァ-ヶ]/g;

/** 가타카나를 히라가나로. 장음 ー 등 나머지는 그대로 둔다. */
export function toHiragana(s: string): string {
  return s.replace(KATA, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

const KANA_RE = /^[ぁ-ゟ゠-ヿー・]+$/;
export const isKana = (s: string) => s !== "" && KANA_RE.test(s);

/** 한자(々 포함)인가. */
export const isKanjiChar = (c: string) => /[㐀-鿿豈-﫿々〆]/.test(c);
const isKanaChar = (c: string) => /[ぁ-ゟ゠-ヿ]/.test(c);

/**
 * 送り仮名 변형을 하나로 모으는 열쇠. 한자 뒤에 붙은 가나는 빼고 마지막 글자만 남긴다.
 * 終わる·終る → 終る, 行なう·行う → 行う, 取り扱う·取扱う → 取扱う. 앞에 붙은 가나(お茶)는 남긴다.
 * 한자가 없으면 null.
 */
export function stemKey(word: string): string | null {
  const cs = [...word];
  if (!cs.some(isKanjiChar)) return null;
  let out = "";
  let seenKanji = false;
  cs.forEach((c, i) => {
    if (isKanjiChar(c)) {
      seenKanji = true;
      out += c;
    } else if (!(seenKanji && isKanaChar(c)) || i === cs.length - 1) out += c;
  });
  return out;
}
