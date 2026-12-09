/**
 * 사전 조회 (docs/06 §4.4 사전 패널, §6.3). 서버가 읽기 전용으로 연다.
 * 단어 → 사전별(일일·일한·일영) 항목, 읽기 → 항목, 한자 → 상용한자 정보(훈음 보완, 05 카드).
 * 찾는 순서(사전마다): 표기 일치 → 없으면 送り仮名 변형(stem) → 가나만이면 읽기 일치.
 */
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { type ImportMeta, SOURCES, type SourceId, type SourceInfo, dictPath, readMeta, sourcePageUrl } from "./db.ts";
import { isKana, isKanjiChar, stemKey, toHiragana } from "./kana.ts";
import type { KanjiRow } from "./kanji.ts";

export type DictEntry = {
  id: number;
  word: string;
  reading: string | null;
  pos: string;
  senses: string[];
  /** 어떻게 찾았나: 표기 일치 / 送り仮名 변형 / 읽기 일치 */
  match: "word" | "variant" | "reading";
  /** 원문 페이지(위키낱말사전 문서 등) */
  url: string;
};

export type SourceResult = { source: SourceInfo; entries: DictEntry[] };

export type WordLookup = {
  word: string;
  reading: string | null;
  /** 가져온 사전 순서(jawiki, kowiki, jmdict). 항목이 없는 사전도 빈 배열로 싣는다 */
  results: SourceResult[];
  /** 단어 속 한자의 상용한자 정보(06 §6.3-3 훈음 보완). 표에 없는 글자는 뺀다 */
  kanji: KanjiRow[];
  kanjiSource: SourceInfo;
};

export type LookupOptions = { sources?: SourceId[]; limit?: number };

const ORDER: SourceId[] = ["jawiki", "kowiki", "jmdict"];

type Row = { id: number; word: string; reading: string | null; pos: string; senses: string; rmatch: number; hasr: number };
type KanjiDbRow = { char: string; korean: string; hunum: string; eum: string; on: string; kun: string; strokes: number | null; kanken: number | null; grade: number | null };

const toKanji = (r: KanjiDbRow): KanjiRow => ({
  char: r.char, korean: r.korean, hunum: JSON.parse(r.hunum) as string[], eum: r.eum,
  on: JSON.parse(r.on) as string[], kun: JSON.parse(r.kun) as string[],
  strokes: r.strokes, kanken: r.kanken, grade: r.grade,
});

export class Dict {
  readonly db: DatabaseSync;
  readonly path: string;

  constructor(path: string) {
    this.path = path;
    this.db = new DatabaseSync(path, { readOnly: true });
  }

  close(): void {
    if (this.db.isOpen) this.db.close();
  }

  /** 가져온 자료 정보와 항목 수 */
  status(): { meta: Record<string, ImportMeta>; counts: Record<string, number>; kanji: number } {
    const counts: Record<string, number> = {};
    for (const r of this.db.prepare("SELECT source, COUNT(*) AS n FROM entries GROUP BY source").all() as { source: string; n: number }[]) {
      counts[r.source] = r.n;
    }
    const kanji = (this.db.prepare("SELECT COUNT(*) AS n FROM kanji").get() as { n: number }).n;
    return { meta: readMeta(this.db), counts, kanji };
  }

  private find(source: SourceId, key: string, kind: "word" | "stem" | "reading", reading: string, limit: number): Row[] {
    return this.db
      .prepare(
        `SELECT e.id, e.word, e.reading, e.pos, e.senses,
           EXISTS(SELECT 1 FROM keys r WHERE r.entry_id = e.id AND r.kind = 'reading' AND r.key = ?) AS rmatch,
           EXISTS(SELECT 1 FROM keys r WHERE r.entry_id = e.id AND r.kind = 'reading') AS hasr
         FROM entries e
         WHERE e.source = ? AND e.id IN (SELECT entry_id FROM keys WHERE key = ? AND kind = ? AND source = ?)
         ORDER BY e.id LIMIT ?`,
      )
      .all(reading, source, key, kind, source, limit) as Row[];
  }

  private toEntry(source: SourceId, r: Row, match: DictEntry["match"]): DictEntry {
    return {
      id: r.id, word: r.word, reading: r.reading, pos: r.pos, senses: JSON.parse(r.senses) as string[],
      match, url: sourcePageUrl(source, r.word),
    };
  }

  /** 한 사전에서 단어 찾기 */
  private wordIn(source: SourceId, word: string, reading: string | null, limit: number): DictEntry[] {
    const r = reading ? toHiragana(reading) : "";
    // 읽기를 주었으면, 읽기가 맞는 항목이 있을 때 그것(과 읽기 정보가 없는 항목)만 남긴다.
    const byReading = (rows: Row[]) => (r && rows.some((x) => x.rmatch) ? rows.filter((x) => x.rmatch || !x.hasr) : rows);
    let rows = byReading(this.find(source, word, "word", r, limit));
    if (rows.length) return rows.map((x) => this.toEntry(source, x, "word"));
    const stem = stemKey(word);
    if (stem) {
      rows = this.find(source, stem, "stem", r, limit);
      // 변형은 읽기가 어긋나면 다른 단어일 수 있다(읽기 정보가 없는 항목은 남긴다).
      if (r) rows = rows.filter((x) => x.rmatch || !x.hasr);
      if (rows.length) return rows.map((x) => this.toEntry(source, x, "variant"));
    }
    if (isKana(word)) {
      rows = this.find(source, toHiragana(word), "reading", toHiragana(word), limit);
      if (rows.length) return rows.map((x) => this.toEntry(source, x, "reading"));
    }
    return [];
  }

  /** 단어 조회. reading은 kuromoji 읽기(가타카나여도 된다) */
  lookupWord(word: string, reading?: string | null, opts: LookupOptions = {}): WordLookup {
    const w = word.trim();
    const limit = opts.limit ?? 20;
    const sources = opts.sources ?? ORDER;
    return {
      word: w,
      reading: reading ? toHiragana(reading) : null,
      results: ORDER.filter((s) => sources.includes(s)).map((s) => ({ source: SOURCES[s], entries: w ? this.wordIn(s, w, reading ?? null, limit) : [] })),
      kanji: this.kanjiOf(w),
      kanjiSource: SOURCES.kanji,
    };
  }

  /** 읽기로만 찾기(가타카나도 된다). 사전마다 항목 */
  lookupReading(reading: string, opts: LookupOptions = {}): SourceResult[] {
    const r = toHiragana(reading.trim());
    const limit = opts.limit ?? 20;
    const sources = opts.sources ?? ORDER;
    return ORDER.filter((s) => sources.includes(s)).map((s) => ({
      source: SOURCES[s],
      entries: r ? this.find(s, r, "reading", r, limit).map((x) => this.toEntry(s, x, "reading")) : [],
    }));
  }

  lookupKanji(char: string): KanjiRow | null {
    const r = this.db.prepare(`SELECT * FROM kanji WHERE char = ?`).get(char) as KanjiDbRow | undefined;
    return r ? toKanji(r) : null;
  }

  /** 단어 속 한자마다 상용한자 정보(같은 글자는 한 번) */
  kanjiOf(word: string): KanjiRow[] {
    const seen = new Set<string>();
    const out: KanjiRow[] = [];
    for (const c of word) {
      if (!isKanjiChar(c) || seen.has(c)) continue;
      seen.add(c);
      const k = this.lookupKanji(c);
      if (k) out.push(k);
    }
    return out;
  }

  /** 상용한자 전체(05 §6 /api/kanji 격자). 한검 급수 높은 것(10급)부터, 같은 급수는 표 순서 */
  listKanji(): KanjiRow[] {
    return (this.db.prepare(`SELECT * FROM kanji ORDER BY kanken DESC, rowid`).all() as KanjiDbRow[]).map(toKanji);
  }

  /** 그 한자가 들어간 JMdict 단어(05 §2.2). 짧은 단어부터 */
  wordsWithKanji(char: string, limit = 8): DictEntry[] {
    const rows = this.db
      .prepare(
        `SELECT e.id, e.word, e.reading, e.pos, e.senses, 0 AS rmatch, 0 AS hasr FROM entries e
         WHERE e.source = 'jmdict' AND e.word LIKE ? ORDER BY length(e.word), e.id LIMIT ?`,
      )
      .all(`%${char}%`, limit) as Row[];
    return rows.map((x) => this.toEntry("jmdict", x, "word"));
  }
}

const cache = new Map<string, Dict>();

/** <dataDir>/dict/dict.sqlite 를 연다. 파일이 없으면 null("사전을 먼저 가져오세요", 05 §2.4). 같은 경로는 한 번만 연다 */
export function openDict(dataDir: string): Dict | null {
  const p = dictPath(dataDir);
  const hit = cache.get(p);
  if (hit && hit.db.isOpen) return hit;
  if (!existsSync(p)) return null;
  const d = new Dict(p);
  cache.set(p, d);
  return d;
}

/** 열어 둔 사전을 모두 닫는다(가져오기 뒤, 테스트 정리) */
export function closeDicts(): void {
  for (const d of cache.values()) d.close();
  cache.clear();
}

/** 사전이 없을 때의 안내 문구. 화면은 이 문구 대신 [사전 내려받기] 버튼을 보인다(src/web/dictInstall.ts) */
export const IMPORT_HINT = "설정 화면의 [사전 내려받기]를 누르세요. 명령으로는 npm run import:dict -- --download all";
