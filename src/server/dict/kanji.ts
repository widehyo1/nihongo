/**
 * 상용한자표 가져오기 (docs/05 §2.1). zip(안에 xlsx, 이름은 CP949) 또는 xlsx를 받아 kanji 표에 넣는다.
 * 시트 `상용한자2136자`를 머리글 이름으로 열을 찾아 읽는다.
 */
import type { DatabaseSync } from "node:sqlite";
import { readSheet, sheetNames } from "./xlsx.ts";
import { readZip } from "./zip.ts";

export type KanjiRow = {
  char: string;
  /** 한국 한자(구자체). 같으면 char와 같다 */
  korean: string;
  /** 대표 훈음 ["볼 견", "뵈올 현"] */
  hunum: string[];
  /** 대표음 "견" */
  eum: string;
  /** 음독(히라가나로 적혀 있다) */
  on: string[];
  kun: string[];
  strokes: number | null;
  /** 한검 급수 10…2, 준2급은 2.5 */
  kanken: number | null;
  /** 학년 1–6, 중학교는 7 */
  grade: number | null;
};

export const KANJI_SHEET = "상용한자2136자";

/** "볼 견: | 뵈올 현:" → ["볼 견", "뵈올 현"]. 장음 표시 `:` `(:)`는 지운다. */
export function parseHunum(s: string): string[] {
  return s.split("|").map((x) => x.replace(/\(:\)/g, "").replace(/:/g, "").trim()).filter(Boolean);
}

/** "音⇒ か、け" → ["か", "け"], "訓⇒ 無し" → [] */
export function parseOnKun(s: string): string[] {
  const body = s.includes("⇒") ? s.slice(s.indexOf("⇒") + 1) : s;
  const t = body.trim();
  if (t === "" || t === "無し") return [];
  return t.split(/[、,，・]/).map((x) => x.trim()).filter((x) => x && x !== "無し");
}

/** "25" / "한검준2급" → 2.5, "100" / "한검10급" → 10 */
export function parseKanken(s: string): number | null {
  const t = s.trim();
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t) / 10;
  const m = t.match(/(준)?(\d+)급/);
  if (!m) return null;
  return Number(m[2]) + (m[1] ? 0.5 : 0);
}

/** "소학교5학년" → 5, "중학교" → 7 */
export function parseGrade(s: string): number | null {
  const m = s.match(/소학교\s*(\d)/);
  if (m) return Number(m[1]);
  return s.includes("중학교") ? 7 : null;
}

/** 시트 행 → KanjiRow. 머리글은 같은 이름이 여럿이면 처음 것을 쓴다(05 §2.1 표의 열). */
export function kanjiRowsFromSheet(rows: string[][]): KanjiRow[] {
  const head = rows[0] ?? [];
  const col = (name: string) => {
    const i = head.indexOf(name);
    if (i < 0) throw new Error(`상용한자 시트에 '${name}' 열이 없습니다`);
    return i;
  };
  const c = {
    char: col("일본한자"), korean: col("한국한자"), hunum: col("대표훈음"), eum: col("대표음"),
    strokes: col("일본획수"), kanken: col("한검급수"), grade: col("학년"), on: col("일본음"), kun: col("일본훈"),
  };
  const out: KanjiRow[] = [];
  for (const r of rows.slice(1)) {
    const get = (i: number) => (r[i] ?? "").trim();
    const char = get(c.char);
    if (!char) continue;
    const strokes = Number(get(c.strokes));
    out.push({
      char,
      korean: get(c.korean) || char,
      hunum: parseHunum(get(c.hunum)),
      eum: get(c.eum),
      on: parseOnKun(get(c.on)),
      kun: parseOnKun(get(c.kun)),
      strokes: get(c.strokes) && Number.isFinite(strokes) ? strokes : null,
      kanken: parseKanken(get(c.kanken)),
      grade: parseGrade(get(c.grade)),
    });
  }
  return out;
}

const isZip = (b: Uint8Array) => b[0] === 0x50 && b[1] === 0x4b;

/** zip 또는 xlsx 바이트에서 상용한자 행을 꺼낸다. zip이면 안의 xlsx 중 시트가 있는 것을 고른다. */
export function readKanjiRows(bytes: Uint8Array): KanjiRow[] {
  if (!isZip(bytes)) throw new Error("zip/xlsx 파일이 아닙니다");
  const items = readZip(bytes);
  const isXlsx = items.some((f) => f.name === "xl/workbook.xml");
  const books = isXlsx ? [bytes] : items.filter((f) => /\.xlsx$/i.test(f.name)).map((f) => f.data());
  for (const b of books) {
    if (!sheetNames(b).includes(KANJI_SHEET)) continue;
    return kanjiRowsFromSheet(readSheet(b, KANJI_SHEET)!);
  }
  throw new Error(`'${KANJI_SHEET}' 시트를 찾지 못했습니다`);
}

/** kanji 표를 통째로 바꾼다. 넣은 글자 수를 돌려준다. */
export function replaceKanji(db: DatabaseSync, rows: KanjiRow[]): number {
  const ins = db.prepare(
    `INSERT OR REPLACE INTO kanji (char, korean, hunum, eum, "on", kun, strokes, kanken, grade) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  db.exec("BEGIN");
  try {
    db.exec("DELETE FROM kanji");
    for (const k of rows) {
      ins.run(k.char, k.korean, JSON.stringify(k.hunum), k.eum, JSON.stringify(k.on), JSON.stringify(k.kun), k.strokes, k.kanken, k.grade);
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return rows.length;
}
