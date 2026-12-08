/**
 * 사전 저장소 (docs/06 §5.1 `dataDir/dict/*.sqlite`, §6.3). Node 24 내장 node:sqlite를 쓴다.
 * 한 파일 <dataDir>/dict/dict.sqlite 에 사전 셋(일일·일한·일영)과 상용한자표를 둔다.
 *
 * entries: 사전 항목 하나(kaikki 한 줄, JMdict 한 단어). senses는 뜻풀이 문자열 배열(JSON).
 * keys:    항목을 찾는 열쇠. kind = word(표기) | reading(읽기, 히라가나) | stem(送り仮名 열쇠, kana.ts)
 * kanji:   상용한자 2136자 (docs/05 §2.1)
 * meta:    가져온 자료별 정보 {source: {file, sha1, importedAt, count}} (JSON)
 */
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { stemKey, toHiragana } from "./kana.ts";

export type SourceId = "jawiki" | "kowiki" | "jmdict";
export type SourceInfo = { id: SourceId | "kanji"; label: string; kind: string; license: string; url: string };

/** 출처 표시 (06 §6.3 라이선스). 조회 결과에 그대로 싣는다. */
export const SOURCES: Record<SourceId | "kanji", SourceInfo> = {
  jawiki: {
    id: "jawiki", kind: "일일", label: "ウィクショナリー日本語版 (Wiktionary, kaikki.org 추출)",
    license: "CC BY-SA 4.0", url: "https://ja.wiktionary.org/",
  },
  kowiki: {
    id: "kowiki", kind: "일한", label: "한국어 위키낱말사전 (Wiktionary, kaikki.org 추출)",
    license: "CC BY-SA 4.0", url: "https://ko.wiktionary.org/",
  },
  jmdict: {
    id: "jmdict", kind: "일영", label: "JMdict (EDRDG, jmdict-simplified)",
    license: "CC BY-SA 4.0", url: "https://www.edrdg.org/jmdict/j_jmdict.html",
  },
  kanji: {
    id: "kanji", kind: "한자", label: "일본상용한자 2136자 Ver 2.01 (개인 편집 자료, DC 일어갤러리)",
    license: "배포 허락 미명시 — 개인용", url: "",
  },
};

/** 표제어 페이지 주소. 위키낱말사전은 단어 문서로, JMdict는 사전 소개로. */
export function sourcePageUrl(source: SourceId, word: string): string {
  if (source === "jawiki") return `https://ja.wiktionary.org/wiki/${encodeURIComponent(word)}`;
  if (source === "kowiki") return `https://ko.wiktionary.org/wiki/${encodeURIComponent(word)}`;
  return `https://www.edrdg.org/jmwsgi/srchres.py?s1=1&y1=1&t1=${encodeURIComponent(word)}`;
}

export const dictPath = (dataDir: string) => join(dataDir, "dict", "dict.sqlite");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entries (
  id INTEGER PRIMARY KEY,
  source TEXT NOT NULL,
  word TEXT NOT NULL,
  reading TEXT,
  pos TEXT NOT NULL DEFAULT '',
  senses TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS entries_source ON entries(source);
CREATE TABLE IF NOT EXISTS keys (
  key TEXT NOT NULL,
  kind TEXT NOT NULL,
  entry_id INTEGER NOT NULL,
  source TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS keys_key ON keys(key, kind);
CREATE INDEX IF NOT EXISTS keys_source ON keys(source);
CREATE INDEX IF NOT EXISTS keys_entry ON keys(entry_id);
CREATE TABLE IF NOT EXISTS kanji (
  char TEXT PRIMARY KEY,
  korean TEXT NOT NULL,
  hunum TEXT NOT NULL,
  eum TEXT NOT NULL,
  "on" TEXT NOT NULL,
  kun TEXT NOT NULL,
  strokes INTEGER,
  kanken REAL,
  grade INTEGER
);
`;

/** 쓰기용으로 연다(없으면 만든다). 가져오기 도구와 테스트가 쓴다. */
export function openDictWritable(path: string): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = DELETE; PRAGMA synchronous = OFF;");
  db.exec(SCHEMA);
  return db;
}

export type EntryInput = {
  source: SourceId;
  /** 대표 표기 */
  word: string;
  /** 대표 읽기(히라가나). 모르면 null(한국어 위키낱말사전 대부분) */
  reading: string | null;
  pos: string;
  senses: string[];
  /** 찾는 표기 전부(대표 표기 포함) */
  words: string[];
  /** 찾는 읽기 전부 */
  readings: string[];
};

/** 항목 넣기용 준비된 문장 묶음. 트랜잭션 안에서 여러 번 부른다. */
export function entryWriter(db: DatabaseSync): (e: EntryInput) => void {
  const ins = db.prepare("INSERT INTO entries (source, word, reading, pos, senses) VALUES (?, ?, ?, ?, ?)");
  const key = db.prepare("INSERT INTO keys (key, kind, entry_id, source) VALUES (?, ?, ?, ?)");
  return (e) => {
    const id = Number(ins.run(e.source, e.word, e.reading, e.pos, JSON.stringify(e.senses)).lastInsertRowid);
    const words = new Set(e.words.filter(Boolean));
    words.add(e.word);
    const stems = new Set<string>();
    for (const w of words) {
      key.run(w, "word", id, e.source);
      const s = stemKey(w);
      if (s) stems.add(s);
    }
    for (const s of stems) key.run(s, "stem", id, e.source);
    for (const r of new Set(e.readings.filter(Boolean).map(toHiragana))) key.run(r, "reading", id, e.source);
  };
}

/** 한 자료를 통째로 바꿔 넣는다. 지우기와 넣기를 한 트랜잭션으로. */
export async function replaceSource(
  db: DatabaseSync,
  source: SourceId,
  fill: (put: (e: EntryInput) => void) => Promise<void> | void,
): Promise<number> {
  const put = entryWriter(db);
  let n = 0;
  db.exec("BEGIN");
  try {
    db.prepare("DELETE FROM keys WHERE source = ?").run(source);
    db.prepare("DELETE FROM entries WHERE source = ?").run(source);
    await fill((e) => {
      put(e);
      n++;
    });
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return n;
}

export type ImportMeta = { file: string; sha1: string; importedAt: string; count: number; version?: string };

export function setMeta(db: DatabaseSync, source: string, m: ImportMeta): void {
  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(source, JSON.stringify(m));
}

export function readMeta(db: DatabaseSync): Record<string, ImportMeta> {
  const out: Record<string, ImportMeta> = {};
  for (const r of db.prepare("SELECT key, value FROM meta").all() as { key: string; value: string }[]) {
    out[r.key] = JSON.parse(r.value) as ImportMeta;
  }
  return out;
}
