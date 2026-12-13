/**
 * 사전 자료 가져오기 묶음 (docs/06 §10 T9). tools/import-dict.ts 와 테스트가 부른다.
 * 자료마다 따로 바꿔 넣으므로 일부만 다시 가져와도 된다.
 */
import { createHash } from "node:crypto";
import { createReadStream, readFileSync } from "node:fs";
import { basename } from "node:path";
import { type ImportMeta, dictPath, openDictWritable, replaceSource, setMeta } from "./db.ts";
import { jmdictWordToEntry, loadJmdictFile } from "./jmdict.ts";
import { readKaikki } from "./kaikki.ts";
import { readKanjiRows, replaceKanji } from "./kanji.ts";
import { closeDicts } from "./lookup.ts";

export type ImportFiles = {
  /** 일본어 위키낱말사전 kaikki JSONL */
  ja?: string;
  /** 한국어 위키낱말사전 kaikki JSONL */
  ko?: string;
  /** jmdict-simplified JSON(.json/.zip/.tgz) */
  jmdict?: string;
  /** 상용한자 zip 또는 xlsx */
  kanji?: string;
};

async function sha1File(file: string): Promise<string> {
  const h = createHash("sha1");
  for await (const chunk of createReadStream(file)) h.update(chunk as Buffer);
  return h.digest("hex");
}

/** 주어진 자료만 <dataDir>/dict/dict.sqlite 에 넣는다. 자료별 항목 수를 돌려준다. */
export async function importDict(
  dataDir: string,
  files: ImportFiles,
  log: (msg: string) => void = () => {},
): Promise<Record<string, ImportMeta>> {
  const path = dictPath(dataDir);
  const db = openDictWritable(path);
  const out: Record<string, ImportMeta> = {};
  const done = async (key: string, file: string, count: number, version?: string) => {
    const m: ImportMeta = { file: basename(file), sha1: await sha1File(file), importedAt: new Date().toISOString(), count, ...(version ? { version } : {}) };
    setMeta(db, key, m);
    out[key] = m;
    log(`${key}: ${count}개`);
  };
  try {
    for (const [key, source] of [["ja", "jawiki"], ["ko", "kowiki"]] as const) {
      const file = files[key];
      if (!file) continue;
      log(`${source}: ${file} 읽는 중`);
      let bad = 0;
      const n = await replaceSource(db, source, async (put) => {
        bad = (await readKaikki(file, source, put)).bad;
      });
      if (bad) log(`${source}: 깨진 줄 ${bad}개는 건너뜀`);
      await done(source, file, n);
    }
    if (files.jmdict) {
      log(`jmdict: ${files.jmdict} 읽는 중`);
      const j = loadJmdictFile(files.jmdict);
      const n = await replaceSource(db, "jmdict", (put) => {
        for (const w of j.words) {
          const e = jmdictWordToEntry(w);
          if (e) put(e);
        }
      });
      await done("jmdict", files.jmdict, n, [j.version, j.dictDate].filter(Boolean).join(" "));
    }
    if (files.kanji) {
      log(`kanji: ${files.kanji} 읽는 중`);
      const n = replaceKanji(db, readKanjiRows(new Uint8Array(readFileSync(files.kanji))));
      await done("kanji", files.kanji, n);
    }
    db.exec("ANALYZE");
  } finally {
    db.close();
  }
  // 서버가 열어 둔 읽기 핸들이 있으면 다음 조회 때 새로 연다.
  closeDicts();
  return out;
}

/** 업로드된 zip/xlsx 바이트로 kanji 표만 바꾼다. DB를 열기 전에 형식을 먼저 검사한다. */
export function importKanjiBytes(dataDir: string, bytes: Uint8Array, fileName: string): ImportMeta {
  const rows = readKanjiRows(bytes);
  if (rows.length === 0) throw new Error("상용한자 시트에 글자가 없습니다");
  const db = openDictWritable(dictPath(dataDir));
  try {
    const count = replaceKanji(db, rows);
    const meta: ImportMeta = {
      file: basename(fileName) || "kanji.zip",
      sha1: createHash("sha1").update(bytes).digest("hex"),
      importedAt: new Date().toISOString(),
      count,
    };
    setMeta(db, "kanji", meta);
    db.exec("ANALYZE");
    return meta;
  } finally {
    db.close();
    closeDicts();
  }
}
