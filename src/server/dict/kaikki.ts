/**
 * kaikki.org 위키낱말사전 JSONL 가져오기 (docs/06 §6.1, §6.3-1). 한 줄이 한 항목(표제어 + 품사).
 * 일본어판(jawiki, 일일)과 한국어판(kowiki, 일한)의 모양이 같아 같은 변환을 쓴다.
 * 읽기: 일본어판은 forms의 transliteration(태그 없는 것). 한국어판은 대개 읽기가 없다(IPA뿐).
 */
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import type { EntryInput } from "./db.ts";
import { isKana } from "./kana.ts";

type KForm = { form?: string; tags?: string[] };
type KSense = { glosses?: string[]; tags?: string[] };
export type KaikkiLine = {
  word?: string;
  lang_code?: string;
  pos?: string;
  pos_title?: string;
  forms?: KForm[];
  senses?: KSense[];
  redirects?: string[];
};

/** 음독·훈독 같은 글자 읽기 태그. 이것이 붙은 transliteration은 단어 읽기가 아니다. */
const CHAR_READING_TAGS = new Set(["go-on", "kan-on", "to-on", "kun", "on", "kan'yō-on", "joyo"]);
const WORD_FORM_TAGS = new Set(["alternative", "kanji", "canonical", "kyūjitai", "shinjitai"]);
const NOT_WORD_TAGS = new Set(["romanization", "transliteration", "inflection-template", "table-tags"]);

/** 표기로 쓸 수 있는 모양인가(공백·괄호·로마자가 없는 일본어 글자열) */
const wordLike = (s: string) => s !== "" && !/[\s()（）a-zA-Z0-9]/.test(s);

export function kaikkiToEntry(o: KaikkiLine, source: "jawiki" | "kowiki"): EntryInput | null {
  const word = o.word?.trim();
  if (!word) return null;
  if (o.lang_code && o.lang_code !== "ja") return null;
  const senses: string[] = [];
  for (const s of o.senses ?? []) {
    if (s.tags?.includes("no-gloss")) continue;
    const g = (s.glosses ?? []).map((x) => x.trim()).filter(Boolean).join(" ");
    if (g) senses.push(g);
  }
  if (senses.length === 0) return null;

  const readings: string[] = [];
  const words: string[] = [word];
  for (const f of o.forms ?? []) {
    const form = f.form?.trim();
    if (!form) continue;
    const tags = f.tags ?? [];
    if (tags.includes("transliteration")) {
      if (isKana(form) && !tags.some((t) => CHAR_READING_TAGS.has(t))) readings.push(form);
    } else if (tags.some((t) => WORD_FORM_TAGS.has(t)) && !tags.some((t) => NOT_WORD_TAGS.has(t)) && wordLike(form)) {
      words.push(form);
    }
  }
  for (const r of o.redirects ?? []) if (wordLike(r)) words.push(r);
  if (isKana(word)) readings.unshift(word);

  return {
    source,
    word,
    reading: readings[0] ?? null,
    pos: o.pos_title ?? o.pos ?? "",
    senses,
    words,
    readings,
  };
}

/** JSONL 파일을 한 줄씩 읽어 항목을 넘긴다. 깨진 줄은 센다. */
export async function readKaikki(
  file: string,
  source: "jawiki" | "kowiki",
  put: (e: EntryInput) => void,
): Promise<{ lines: number; bad: number }> {
  const rl = createInterface({ input: createReadStream(file, "utf8"), crlfDelay: Infinity });
  let lines = 0;
  let bad = 0;
  for await (const line of rl) {
    if (!line.trim()) continue;
    lines++;
    let o: KaikkiLine;
    try {
      o = JSON.parse(line) as KaikkiLine;
    } catch {
      bad++;
      continue;
    }
    const e = kaikkiToEntry(o, source);
    if (e) put(e);
  }
  return { lines, bad };
}
