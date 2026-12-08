/** 일본어 금칙 처리 문자 (docs/02 §2.2). */

const LINE_START_FORBIDDEN = new Set([
  ..."、。，．,.)]）】」』〕〉》｝〙〗・：；:;！？!?‐ー～…‥ゝゞ々",
  ..."ぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶ",
]);

const LINE_END_FORBIDDEN = new Set([..."「『（【〔〈《｛〘〖(["]);

/** 줄 머리에 오면 안 되는 글자(구두점, 닫는 괄호, 작은 가나, 장음 등). */
export function isLineStartForbidden(ch: string): boolean {
  return LINE_START_FORBIDDEN.has(ch);
}

/** 줄 끝에 오면 안 되는 글자(여는 괄호). */
export function isLineEndForbidden(ch: string): boolean {
  return LINE_END_FORBIDDEN.has(ch);
}
