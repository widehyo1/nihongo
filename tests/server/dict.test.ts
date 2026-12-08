import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { importDict } from "../../src/server/dict/importer.ts";
import { jmdictWordToEntry } from "../../src/server/dict/jmdict.ts";
import { kaikkiToEntry } from "../../src/server/dict/kaikki.ts";
import { stemKey, toHiragana } from "../../src/server/dict/kana.ts";
import { parseGrade, parseHunum, parseKanken, parseOnKun, readKanjiRows } from "../../src/server/dict/kanji.ts";
import { type Dict, closeDicts, openDict } from "../../src/server/dict/lookup.ts";

const FIX = join(import.meta.dirname, "../fixtures/dict");
const f = (n: string) => join(FIX, n);

describe("가나·열쇠", () => {
  it("가타카나를 히라가나로", () => {
    expect(toHiragana("ゲキド")).toBe("げきど");
    expect(toHiragana("コーヒー")).toBe("こーひー");
  });
  it("送り仮名 변형이 같은 열쇠가 된다", () => {
    expect(stemKey("終わる")).toBe(stemKey("終る"));
    expect(stemKey("行なう")).toBe("行う");
    expect(stemKey("取り扱う")).toBe("取扱う");
    expect(stemKey("お茶")).toBe("お茶");
    expect(stemKey("かえる")).toBeNull();
  });
});

describe("상용한자 열 해석 (05 §2.1)", () => {
  it("훈음의 | 와 장음 표시", () => {
    expect(parseHunum("볼 견: | 뵈올 현:")).toEqual(["볼 견", "뵈올 현"]);
    expect(parseHunum("사이 간(:)")).toEqual(["사이 간"]);
  });
  it("음·훈", () => {
    expect(parseOnKun("音⇒ か、け")).toEqual(["か", "け"]);
    expect(parseOnKun("訓⇒ 無し")).toEqual([]);
  });
  it("급수·학년", () => {
    expect(parseKanken("25")).toBe(2.5);
    expect(parseKanken("한검준2급")).toBe(2.5);
    expect(parseKanken("100")).toBe(10);
    expect(parseGrade("소학교5학년")).toBe(5);
    expect(parseGrade("중학교")).toBe(7);
  });
  it("zip(이름 CP949) 안 xlsx의 상용한자 시트를 읽는다", async () => {
    const rows = readKanjiRows(new Uint8Array(await readFile(f("kanji.zip"))));
    expect(rows).toHaveLength(8);
    const by = Object.fromEntries(rows.map((r) => [r.char, r]));
    expect(by["家"]).toEqual({
      char: "家", korean: "家", hunum: ["집 가"], eum: "가", on: ["か", "け"], kun: ["いえ", "や"],
      strokes: 10, kanken: 9, grade: 2,
    });
    expect(by["見"]!.hunum).toEqual(["볼 견", "뵈올 현"]);
    expect(by["騒"]!.korean).toBe("騷");
    expect(by["渦"]!.kun).toEqual(["うず"]); // 인라인 문자열 칸
    expect(by["匂"]!.on).toEqual([]);
    expect(by["渦"]!.kanken).toBe(2.5);
  });
});

describe("변환", () => {
  it("kaikki: 단어 읽기만 읽기로, 한자 음훈은 빼고, 뜻 없는 항목은 버린다", () => {
    const ao = kaikkiToEntry(
      { word: "青", forms: [{ form: "セイ", tags: ["transliteration", "kan-on"] }, { form: "あお", tags: ["transliteration", "kun"] }], senses: [{ glosses: ["色"] }] },
      "jawiki",
    );
    expect(ao!.readings).toEqual([]);
    expect(kaikkiToEntry({ word: "x", senses: [{ tags: ["no-gloss"] }] }, "jawiki")).toBeNull();
    const ko = kaikkiToEntry({ word: "電話", forms: [{ form: "電話する", tags: ["canonical"] }, { form: "den'wa suru", tags: ["romanization"] }], senses: [{ glosses: ["전화하다"] }] }, "kowiki");
    expect(ko!.words).toEqual(["電話", "電話する"]);
    expect(ko!.reading).toBeNull();
  });
  it("jmdict: 첫 표기와 그 읽기, 뜻은 sense마다 ; 로", () => {
    const e = jmdictWordToEntry({
      id: "1", kanji: [{ text: "激怒" }], kana: [{ text: "げきど", appliesToKanji: ["*"] }],
      sense: [{ partOfSpeech: ["n", "vs"], gloss: [{ text: "rage" }, { text: "fury" }] }],
    });
    expect(e).toMatchObject({ word: "激怒", reading: "げきど", pos: "n,vs", senses: ["rage; fury"] });
  });
});

describe("가져오기와 조회", () => {
  let dir = "";
  let dict: Dict;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "nihongo-dict-"));
    const meta = await importDict(dir, {
      ja: f("jawiki.jsonl"), ko: f("kowiki.jsonl"), jmdict: f("jmdict.json.zip"), kanji: f("kanji.zip"),
    });
    expect(meta.jawiki!.count).toBe(8); // 깨진 줄·뜻 없는 항목 제외
    expect(meta.kowiki!.count).toBe(5);
    expect(meta.jmdict!.count).toBe(6);
    expect(meta.jmdict!.version).toContain("3.6.2");
    expect(meta.kanji!.count).toBe(8);
    dict = openDict(dir)!;
  });
  afterAll(async () => {
    closeDicts();
    await rm(dir, { recursive: true, force: true });
  });

  it("dict.sqlite가 없으면 null", () => {
    expect(openDict(join(dir, "없음"))).toBeNull();
  });

  it("단어 → 사전별 뜻과 출처", () => {
    const r = dict.lookupWord("激怒");
    expect(r.results.map((x) => x.source.id)).toEqual(["jawiki", "kowiki", "jmdict"]);
    const [ja, ko, jm] = r.results;
    expect(ja!.entries.map((e) => e.senses[0])).toEqual(["激しく怒ること。", "激しく怒る。"]);
    expect(ja!.entries[0]).toMatchObject({ word: "激怒", reading: "げきど", pos: "名詞", match: "word" });
    expect(ja!.entries[0]!.url).toBe("https://ja.wiktionary.org/wiki/%E6%BF%80%E6%80%92");
    expect(ja!.source.license).toBe("CC BY-SA 4.0");
    expect(ko!.entries[0]!.senses).toEqual(["격노."]);
    expect(jm!.entries[0]!.senses).toEqual(["rage; fury"]);
    expect(jm!.source.label).toContain("JMdict");
    // 훈음 보완 (06 §6.3-3)
    expect(r.kanji.map((k) => `${k.char} ${k.hunum[0]}`)).toEqual(["激 격할 격", "怒 성낼 노"]);
  });

  it("읽기를 주면 읽기가 맞는 항목만", () => {
    const r = dict.lookupWord("今日", "キョウ");
    expect(r.results[0]!.entries.map((e) => e.senses[0])).toEqual(["きょうの漢字表記。"]);
    // 맞는 읽기가 없으면 모두
    expect(dict.lookupWord("今日", "ほげ").results[0]!.entries).toHaveLength(2);
  });

  it("送り仮名 변형으로도 찾는다", () => {
    const r = dict.lookupWord("終る");
    const ja = r.results[0]!.entries;
    expect(ja[0]).toMatchObject({ word: "終わる", match: "variant" });
    // JMdict는 終る 표기가 있어 바로 맞는다
    expect(r.results[2]!.entries[0]).toMatchObject({ word: "終わる", match: "word" });
    // 읽기가 어긋나는 변형은 버린다
    expect(dict.lookupWord("終る", "しまる").results[0]!.entries).toEqual([]);
  });

  it("가나 단어는 표기가 없으면 읽기로 찾는다", () => {
    const r = dict.lookupWord("ありがとう");
    expect(r.results[2]!.entries[0]).toMatchObject({ word: "有難う", match: "reading" });
    const kaeru = dict.lookupWord("かえる");
    expect(kaeru.results[1]!.entries.map((e) => e.senses[0])).toEqual(["개구리.", "돌아가다, 돌아오다."]);
  });

  it("읽기로만 찾기 (가타카나도)", () => {
    const rs = dict.lookupReading("ゲキド");
    expect(rs[0]!.entries).toHaveLength(2);
    expect(rs[2]!.entries[0]!.word).toBe("激怒");
    expect(dict.lookupReading("こーひー")[2]!.entries[0]!.word).toBe("コーヒー");
  });

  it("한자의 음독 태그 읽기로는 단어가 나오지 않는다", () => {
    expect(dict.lookupReading("せい")[0]!.entries).toEqual([]);
  });

  it("한자 조회·목록·그 한자가 든 단어", () => {
    expect(dict.lookupKanji("騒")).toMatchObject({ korean: "騷", on: ["そう"], kun: ["さわぐ"], kanken: 4, grade: 7 });
    expect(dict.lookupKanji("猫")).toBeNull();
    const list = dict.listKanji();
    expect(list).toHaveLength(8);
    expect(list[0]!.char).toBe("見"); // 10급부터
    expect(dict.wordsWithKanji("騒").map((e) => e.word)).toEqual(["騒ぐ", "騒音"]);
  });

  it("다시 가져오면 그 자료만 바뀐다", async () => {
    await importDict(dir, { ko: f("kowiki.jsonl") });
    const d = openDict(dir)!;
    const st = d.status();
    expect(st.counts).toEqual({ jawiki: 8, kowiki: 5, jmdict: 6 });
    expect(st.kanji).toBe(8);
    expect(st.meta.kowiki!.sha1).toMatch(/^[0-9a-f]{40}$/);
    dict = d;
  });
});
