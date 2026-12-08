/**
 * JMdict 가져오기 (docs/05 §2.2, docs/06 §6.3-1 일영). jmdict-simplified의 JSON 판(jmdict-eng-common)을 받는다.
 * .json, .json.zip, .json.tgz 모두 받는다. 한 단어(words[]의 하나)가 항목 하나.
 */
import { readFileSync } from "node:fs";
import type { EntryInput } from "./db.ts";
import { readTarGz, readZip } from "./zip.ts";

type JmText = { text: string; common?: boolean; tags?: string[]; appliesToKanji?: string[] };
type JmSense = { partOfSpeech?: string[]; gloss?: { text: string; lang?: string }[]; misc?: string[] };
export type JmWord = { id: string; kanji: JmText[]; kana: JmText[]; sense: JmSense[] };
export type JmdictFile = { version?: string; dictDate?: string; words: JmWord[] };

/** 검색 전용 표기(sK·sk)는 표제로 쓰지 않는다. */
const searchOnly = (t: JmText) => (t.tags ?? []).some((x) => x === "sK" || x === "sk");

export function jmdictWordToEntry(w: JmWord): EntryInput | null {
  const kanji = w.kanji.filter((k) => !searchOnly(k));
  const kana = w.kana.filter((k) => !searchOnly(k));
  const head = kanji[0]?.text ?? kana[0]?.text;
  if (!head) return null;
  const firstKanji = kanji[0]?.text;
  const reading =
    (firstKanji
      ? kana.find((k) => !k.appliesToKanji || k.appliesToKanji.includes("*") || k.appliesToKanji.includes(firstKanji))
      : kana[0]
    )?.text ?? null;
  const senses = w.sense
    .map((s) => (s.gloss ?? []).filter((g) => !g.lang || g.lang === "eng").map((g) => g.text).join("; "))
    .filter(Boolean);
  if (senses.length === 0) return null;
  const pos = [...new Set(w.sense.flatMap((s) => s.partOfSpeech ?? []))].join(",");
  return {
    source: "jmdict",
    word: head,
    reading,
    pos,
    senses,
    words: [...w.kanji.map((k) => k.text), ...(kanji.length === 0 ? w.kana.map((k) => k.text) : [])],
    readings: w.kana.map((k) => k.text),
  };
}

/** 파일 모양(.json / .zip / .tgz)을 보고 JSON을 꺼낸다. */
export function loadJmdictFile(file: string): JmdictFile {
  const buf = new Uint8Array(readFileSync(file));
  let json: Uint8Array = buf;
  if (buf[0] === 0x50 && buf[1] === 0x4b) {
    const f = readZip(buf).find((x) => /\.json$/i.test(x.name));
    if (!f) throw new Error("zip 안에 .json 파일이 없습니다");
    json = f.data();
  } else if (buf[0] === 0x1f && buf[1] === 0x8b) {
    const f = readTarGz(buf).find((x) => /\.json$/i.test(x.name));
    if (!f) throw new Error("tgz 안에 .json 파일이 없습니다");
    json = f.data;
  }
  const o = JSON.parse(new TextDecoder().decode(json)) as JmdictFile;
  if (!Array.isArray(o.words)) throw new Error("jmdict-simplified 형식이 아닙니다(words 없음)");
  return o;
}
