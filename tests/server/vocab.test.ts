import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.ts";
import { getCards, review } from "../../src/server/cards.ts";
import { DEFAULT_CONFIG } from "../../src/server/config.ts";
import { addWord, cardKeysFor, cardState, listWords, validateVocabKey, vocabCardKeys, wordsPath } from "../../src/server/vocab.ts";

let dir = "";
let textsDir = "";
let dataDir = "";
let app: ReturnType<typeof createApp>;

const post = (path: string, body: unknown, method = "POST") =>
  app.request(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nihongo-vocab-"));
  textsDir = join(dir, "texts");
  dataDir = join(dir, "data");
  await mkdir(join(textsDir, "sub"), { recursive: true });
  await writeFile(join(textsDir, "a.txt"), "# 走る\nメロスは激怒した。\n友は走れと言った。\n");
  await writeFile(join(textsDir, "sub", "b.txt"), "王は激怒した。\n今日も走る。\n");
  app = createApp({ ...DEFAULT_CONFIG, textsDir, dataDir });
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("열쇠·카드", () => {
  it("단어 열쇠 검사: 가타카나 읽기는 히라가나로", () => {
    expect(validateVocabKey("激怒|ゲキド")).toBe("激怒|げきど");
    expect(() => validateVocabKey("激怒")).toThrow();
    expect(() => validateVocabKey("激怒|gekido")).toThrow();
    expect(() => validateVocabKey("|げきど")).toThrow();
  });

  it("카드 열쇠: 한자 단어는 read·write·meaning, 가나만이면 묻는 것이 있는 카드만", () => {
    expect(cardKeysFor("激怒|げきど")).toEqual(["read:激怒|げきど", "write:激怒|げきど", "meaning:激怒|げきど"]);
    expect(cardKeysFor("メロス|めろす")).toEqual(["write:メロス|めろす", "meaning:メロス|めろす"]);
    expect(cardKeysFor("ありがとう|ありがとう")).toEqual(["meaning:ありがとう|ありがとう"]);
  });

  it("숙련도는 카드 평균, 카드가 없으면 null", () => {
    const now = new Date("2026-12-08T00:00:00Z");
    expect(cardState([], now)).toEqual({ mastery: null, due: false });
  });
});

describe("addWord (저장)", () => {
  it("넣으면 words.json과 'vocab' 태그 카드가 생기고, 다시 넣으면 문맥만 더한다", async () => {
    const d = join(dir, "d1");
    const T0 = new Date("2026-12-08T09:00:00Z");
    const r1 = await addWord(d, { key: "激怒|げきど", context: { textId: "a.txt", line: 0, text: "メロスは激怒した。" } }, {
      now: T0,
      lookupMeaning: () => "몹시 성냄\n(격노)",
    });
    expect(r1).toMatchObject({ created: true, addedCards: 3 });
    expect(r1.word).toMatchObject({ key: "激怒|げきど", word: "激怒", reading: "げきど", meaning: "몹시 성냄 (격노)", tags: [] });
    expect(r1.cards.map((c) => c.key)).toEqual(cardKeysFor("激怒|げきど"));
    expect(r1.cards.every((c) => c.tags?.includes("vocab"))).toBe(true);

    // 같은 줄은 한 번, 다른 줄은 더한다. 고른 뜻을 주면 바꾼다. 카드 상태는 그대로
    await review(d, { key: "read:激怒|げきど", result: 2, ms: 1000, typed: "げきど" }, T0);
    const r2 = await addWord(d, { key: "激怒|げきど", context: { textId: "a.txt", line: 0 } }, { now: T0 });
    expect(r2).toMatchObject({ created: false, addedCards: 0 });
    expect(r2.word.contexts).toHaveLength(1);
    const r3 = await addWord(d, { key: "激怒|げきど", meaning: "격노", context: { textId: "sub/b.txt", line: 0 } }, {
      now: T0,
      lineOf: async () => "王は激怒した。",
    });
    expect(r3.word.meaning).toBe("격노");
    expect(r3.word.contexts.map((c) => [c.textId, c.line, c.text])).toEqual([
      ["a.txt", 0, "メロスは激怒した。"],
      ["sub/b.txt", 0, "王は激怒した。"],
    ]);
    expect((await getCards(d, ["read:激怒|げきど"]))[0]!.reps).toBe(1);

    const saved = JSON.parse(await readFile(wordsPath(d), "utf8"));
    expect(saved.version).toBe(1);
    expect(Object.keys(saved.words)).toEqual(["激怒|げきど"]);
    expect(await vocabCardKeys(d)).toEqual(new Set(cardKeysFor("激怒|げきど")));
  });

  it("동시에 넣어도 잃지 않는다", async () => {
    const d = join(dir, "d2");
    await Promise.all(["激怒|げきど", "友|とも", "王|おう", "今日|きょう"].map((key) => addWord(d, { key })));
    expect((await listWords(d)).map((w) => w.key).sort()).toEqual(["今日|きょう", "友|とも", "激怒|げきど", "王|おう"].sort());
  });

  it("손상된 words.json은 옆에 남기고 빈 단어장으로 시작한다", async () => {
    const d = join(dir, "d3");
    await mkdir(join(d, "vocab"), { recursive: true });
    await writeFile(wordsPath(d), "{깨짐");
    expect(await listWords(d)).toEqual([]);
    await addWord(d, { key: "友|とも" });
    expect((await listWords(d)).map((w) => w.key)).toEqual(["友|とも"]);
  });
});

describe("/api/vocab", () => {
  type Item = { key: string; meaning: string; texts: number; mastery: number | null; due: boolean; tags: string[]; contexts: unknown[] };

  it("넣기 → 목록(나온 글 수·숙련도) → 하나 보기(나온 문장) → 태그·거르기 → 밑줄 → 빼기", async () => {
    let res = await post("/api/vocab", { key: "激怒|ゲキド", meaning: "격노", context: { textId: "a.txt", line: 0 } });
    expect(res.status).toBe(201);
    const added = (await res.json()) as { word: Item & { contexts: { text: string }[] }; cards: { key: string }[] };
    expect(added.word.contexts[0]!.text).toBe("メロスは激怒した。"); // 줄 글자열은 서버가 채운다
    expect(added.cards).toHaveLength(3);

    res = await post("/api/vocab", { key: "走る|はしる", context: { textId: "a.txt", line: 1, text: "友は走れと言った。" }, tags: ["동사"] });
    expect(res.status).toBe(201);
    res = await post("/api/vocab", { key: "走る|はしる", context: { textId: "a.txt", line: 1 } });
    expect(res.status).toBe(200);

    res = await app.request("/api/vocab");
    const list = (await res.json()) as { words: Item[]; tags: string[]; texts: { id: string; count: number }[] };
    expect(list.words.map((w) => w.key).sort()).toEqual(["激怒|げきど", "走る|はしる"].sort());
    const gekido = list.words.find((w) => w.key === "激怒|げきど")!;
    expect(gekido).toMatchObject({ meaning: "격노", texts: 2, mastery: 0, due: true });
    expect(list.tags).toEqual(["동사"]);
    expect(list.texts.find((t) => t.id === "a.txt")?.count).toBe(2);

    // 글별·태그별 거르기
    const byTag = (await (await app.request(`/api/vocab?tag=${encodeURIComponent("동사")}`)).json()) as typeof list;
    expect(byTag.words.map((w) => w.key)).toEqual(["走る|はしる"]);
    await post(`/api/vocab?key=${encodeURIComponent("激怒|げきど")}`, { tags: ["감정", "감정", " "] }, "PATCH");
    const byTag2 = (await (await app.request(`/api/vocab?tag=${encodeURIComponent("감정")}`)).json()) as typeof list;
    expect(byTag2.words.map((w) => w.key)).toEqual(["激怒|げきど"]);
    expect(byTag2.words[0]!.tags).toEqual(["감정"]);
    // 走る는 sub/b.txt 둘째 줄에도 나온다(색인)
    const byText = (await (await app.request(`/api/vocab?text=${encodeURIComponent("sub/b.txt")}`)).json()) as typeof list;
    expect(byText.words.map((w) => w.key).sort()).toEqual(["激怒|げきど", "走る|はしる"].sort());

    // 하나 보기: 넣은 문맥 먼저, 그다음 서재의 다른 자리
    res = await app.request(`/api/vocab/word?key=${encodeURIComponent("走る|はしる")}`);
    expect(res.status).toBe(200);
    const one = (await res.json()) as { word: Item; sentences: { id: string; line: number; text: string; saved: boolean; surfaces: string[] }[] };
    expect(one.word.contexts).toHaveLength(1);
    expect(one.sentences[0]).toMatchObject({ id: "a.txt", line: 1, text: "友は走れと言った。", saved: true, surfaces: ["走れ"] });
    expect(one.sentences.some((s) => s.id === "sub/b.txt" && s.line === 1 && s.text === "今日も走る。" && !s.saved)).toBe(true);

    // 밑줄: 글 하나의 단어장 단어 자리
    await review(dataDir, { key: "read:走る|はしる", result: 2, ms: 1000, typed: "はしる" });
    await review(dataDir, { key: "write:走る|はしる", result: 2, ms: 1000, typed: "走る" });
    await review(dataDir, { key: "meaning:走る|はしる", result: 2, ms: 1000, typed: "" });
    res = await app.request(`/api/vocab/marks?id=${encodeURIComponent("a.txt")}`);
    const marks = (await res.json()) as { sha1: string; marks: { line: number; start: number; end: number; key: string; due: boolean }[] };
    expect(marks.marks).toEqual([
      { line: 0, start: 4, end: 6, key: "激怒|げきど", due: true },
      { line: 1, start: 2, end: 4, key: "走る|はしる", due: false },
    ]);
    const hashiru = ((await (await app.request("/api/vocab")).json()) as typeof list).words.find((w) => w.key === "走る|はしる")!;
    expect(hashiru.mastery).toBeCloseTo(1 / 21);

    // 빼기: 단어는 지우고 카드는 남긴다
    res = await app.request(`/api/vocab?key=${encodeURIComponent("激怒|げきど")}`, { method: "DELETE" });
    expect(await res.json()).toEqual({ removed: true });
    res = await app.request(`/api/vocab?key=${encodeURIComponent("激怒|げきど")}`, { method: "DELETE" });
    expect(await res.json()).toEqual({ removed: false });
    expect((await getCards(dataDir, ["read:激怒|げきど"])).length).toBe(1);
    expect((await app.request(`/api/vocab/word?key=${encodeURIComponent("激怒|げきど")}`)).status).toBe(404);
  });

  it("잘못된 입력은 400, 없는 글은 404", async () => {
    expect((await post("/api/vocab", { key: "激怒" })).status).toBe(400);
    expect((await post("/api/vocab", { key: "激怒|げきど", context: { textId: "a.txt", line: -1 } })).status).toBe(400);
    expect((await post("/api/vocab", { key: "激怒|げきど", tags: ["a b"] })).status).toBe(400);
    expect((await app.request("/api/vocab/word")).status).toBe(400);
    expect((await app.request("/api/vocab/marks")).status).toBe(400);
    expect((await app.request("/api/vocab/marks?id=none.txt")).status).toBe(404);
    expect((await post(`/api/vocab?key=${encodeURIComponent("無い|ない")}`, { meaning: "x" }, "PATCH")).status).toBe(404);
  });
});

describe("글 옮기기와 문맥 (T19, T2 훅)", () => {
  it("앱 안에서 옮기면 문맥의 글 id가 바뀌고, Finder로 옮긴 글은 GET /api/texts가 이어 준다", async () => {
    const d = await mkdtemp(join(tmpdir(), "nihongo-vocab-move-"));
    const td = join(d, "texts");
    const dd = join(d, "data");
    await mkdir(join(td, "x"), { recursive: true });
    await writeFile(join(td, "m.txt"), "メロスは激怒した。\n");
    const a = createApp({ ...DEFAULT_CONFIG, textsDir: td, dataDir: dd });
    const send = (path: string, body: unknown) =>
      a.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    await addWord(dd, { key: "激怒|げきど", context: { textId: "m.txt", line: 0, text: "メロスは激怒した。" } }, { lookupMeaning: () => "" });

    expect((await send("/api/folders/move", { kind: "text", from: "m.txt", to: "x/m.txt" })).status).toBe(200);
    expect((await listWords(dd))[0]!.contexts.map((c) => c.textId)).toEqual(["x/m.txt"]);

    // Finder 이동: 기록(results.jsonl)이 있는 글을 파일 시스템에서 직접 옮긴다
    const sha1 = ((await (await a.request("/api/texts")).json()) as { id: string; sha1: string }[])[0]!.sha1;
    expect(
      (await send("/api/results", {
        ts: "2026-12-08T00:00:00Z", text: "x/m.txt", text_sha1: sha1, mode: "free", input: "romaji", from_line: 0, next_line: 0,
        completed: true, elapsed_ms: 1000, kpm: 100, cpm: 50, accuracy: 100, lines_done: 1, typos: {},
      })).status,
    ).toBe(201);
    const { rename } = await import("node:fs/promises");
    await rename(join(td, "x", "m.txt"), join(td, "n.txt"));
    const list = (await (await a.request("/api/texts")).json()) as { id: string; plays?: number }[];
    expect(list).toEqual([expect.objectContaining({ id: "n.txt", plays: 1 })]);
    expect((await listWords(dd))[0]!.contexts.map((c) => c.textId)).toEqual(["n.txt"]);
    await rm(d, { recursive: true, force: true });
  });
});
