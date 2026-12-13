/** 사전 API 호출 (src/server/ext/dict.ts, T13). api.ts는 고치지 않고 여기 둔다. */

export type SourceInfo = { id: string; kind: string; label: string; license: string; url: string };
export type DictEntry = {
  id: number;
  word: string;
  reading: string | null;
  pos: string;
  senses: string[];
  match: "word" | "variant" | "reading";
  url: string;
};
export type SourceResult = { source: SourceInfo; entries: DictEntry[] };
export type KanjiRow = {
  char: string;
  korean: string;
  hunum: string[];
  eum: string;
  on: string[];
  kun: string[];
  strokes: number | null;
  kanken: number | null;
  grade: number | null;
};
export type WordPlace = { id: string; title: string; sha1: string; lines: number[]; surfaces: string[] };
export type WordResult = {
  word: string;
  reading: string | null;
  results: SourceResult[];
  kanji: KanjiRow[];
  kanjiSource: SourceInfo;
  /** 단어 열쇠 "기본형|읽기"(06 §5.2). 읽기를 모르면 null */
  key: string | null;
  pos: string;
  texts: WordPlace[];
};
export type KanjiSummary = Pick<KanjiRow, "char" | "korean" | "hunum" | "eum" | "kanken" | "grade"> & { mastery: number | null };
export type KanjiSentence = { id: string; title: string; line: number; text: string };
export type KanjiCard = {
  kanji: KanjiRow;
  source: SourceInfo;
  wordsSource: SourceInfo;
  mastery: number | null;
  words: DictEntry[];
  sentences: KanjiSentence[];
};
export type SplitToken = { surface: string; basic: string; reading: string; pos: string; key: string; start: number; end: number };

/** 사전 파일이 없을 때(503). hint는 가져오기 명령 */
export class DictMissingError extends Error {
  hint: string;
  constructor(message: string, hint: string) {
    super(message);
    this.hint = hint;
  }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const out = (await res.json()) as T & { error?: string; hint?: string; needImport?: boolean };
  if (res.status === 503 && out.needImport) throw new DictMissingError(out.error ?? "사전이 없습니다", out.hint ?? "");
  if (!res.ok) throw new Error(out.error ?? `${res.status} ${url}`);
  return out;
}

const q = encodeURIComponent;

export const dictApi = {
  status: () => call<{ ready: boolean; hint: string; error?: string; counts?: Record<string, number>; kanji?: number }>("/api/dict/status"),
  word: (word: string, reading?: string | null, opts: { texts?: boolean } = {}) =>
    call<WordResult>(`/api/dict/word?word=${q(word)}${reading ? `&reading=${q(reading)}` : ""}${opts.texts === false ? "&texts=0" : ""}`),
  kanji: (char: string) => call<KanjiCard>(`/api/dict/kanji?char=${q(char)}`),
  kanjiList: () => call<{ source: SourceInfo; kanji: KanjiSummary[] }>("/api/kanji"),
  split: (texts: string[]) =>
    call<{ tokens: SplitToken[][] }>("/api/dict/split", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ texts }),
    }),
  importKanji: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return call<{ ok: true; count: number }>("/api/dict/kanji/import", { method: "POST", body: form });
  },
};

/** 한검 급수 표시: 2.5 → "준2급" */
export const kankenLabel = (k: number | null) => (k === null ? "급수 없음" : k === 2.5 ? "준2급" : `${k}급`);
/** 학년 표시: 7 → "중학교" */
export const gradeLabel = (g: number | null) => (g === null ? "학년 없음" : g === 7 ? "중학교" : `${g}학년`);
