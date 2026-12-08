/** 가나 판별과 변환. */

const SMALL = new Set([..."ゃゅょぁぃぅぇぉゎ"]);

/** 가타카나(ァ..ヶ)를 히라가나로 바꾼다. 장음 ー와 그 밖의 글자는 그대로 둔다. */
export function toHiragana(s: string): string {
  let out = "";
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    out += c >= 0x30a1 && c <= 0x30f6 ? String.fromCodePoint(c - 0x60) : ch;
  }
  return out;
}

export function isHiragana(ch: string): boolean {
  const c = ch.codePointAt(0)!;
  return c >= 0x3041 && c <= 0x3096;
}

/** 앞 가나와 합쳐 하나의 음절이 되는 작은 글자(요음, 작은 모음). っ는 포함하지 않는다. */
export function isSmallKana(ch: string): boolean {
  return SMALL.has(ch);
}

/** 반각 출력 가능 ASCII(공백 포함). 로마자 변환을 거치지 않고 그대로 치는 글자. */
export function isAsciiPrintable(ch: string): boolean {
  const c = ch.codePointAt(0)!;
  return c >= 0x20 && c <= 0x7e;
}
