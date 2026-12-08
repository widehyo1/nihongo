import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Question } from "../../src/core/quiz.ts";
import type { Card } from "../../src/core/srs.ts";
import { createApp } from "../../src/server/app.ts";
import { addCards, getCards, review } from "../../src/server/cards.ts";
import { DEFAULT_CONFIG } from "../../src/server/config.ts";
import { closeDicts, importDict } from "../../src/server/dict/index.ts";
import type { ExtContext } from "../../src/server/ext/context.ts";
import { NEW_PER_DAY, decks, parseKanken, resolveDeck, usualKpm } from "../../src/server/ext/study.ts";
import { kuromojiProvider } from "../../src/server/reading.ts";
import { addWord } from "../../src/server/vocab.ts";

const FIX = join(import.meta.dirname, "../fixtures/dict");
/** 서버 시간대의 낮 12시(하루 새 카드 집계가 날짜를 넘지 않게) */
const NOON = new Date(2026, 11, 8, 12, 0, 0);
const at = (min: number) => new Date(NOON.getTime() + min * 60000);

let dir = "";
let textsDir = "";
let dictDir = "";
let dataDir = "";
let n = 0;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nihongo-deck-"));
  textsDir = join(dir, "texts");
  dictDir = join(dir, "dict-data");
  await mkdir(textsDir, { recursive: true });
  await writeFile(join(textsDir, "a.txt"), "# 王\n王は激怒した。\n町が騒ぐ。騒音がひどい。\n家を見る。\n");
  // 상용한자 8자(家 見 間 騒 渦 匂 激 怒)와 JMdict 몇 단어(激怒 騒ぐ 騒音 …)
  await importDict(dictDir, { ja: join(FIX, "jawiki.jsonl"), ko: join(FIX, "kowiki.jsonl"), jmdict: join(FIX, "jmdict.json.zip"), kanji: join(FIX, "kanji.zip") }, () => {});
});
afterAll(async () => {
  closeDicts();
  await rm(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  // 사전은 한 번만 가져오고, 카드 저장소는 테스트마다 새로
  dataDir = join(dir, `data-${n++}`);
  await mkdir(join(dataDir, "dict"), { recursive: true });
  const { copyFile } = await import("node:fs/promises");
  await copyFile(join(dictDir, "dict", "dict.sqlite"), join(dataDir, "dict", "dict.sqlite"));
});

const ctx = (): ExtContext => ({ paths: () => ({ textsDir, dataDir }), getProvider: kuromojiProvider });
const run = (spec: string, now = NOON, count = 20) => {
  const { deck, arg } = resolveDeck(spec);
  return deck({ arg, n: count, now, dataDir, ctx: ctx() });
};
const keys = (cs: Card[]) => cs.map((c) => c.key);

describe("덱 (05 §3.2)", () => {
  it("text:<글 id> — 사전에 있는 단어의 read 카드와 그 한자의 hunum 카드를 나온 순서로", async () => {
    const cs = await run("text:a.txt");
    expect(keys(cs)).toEqual(["read:激怒|げきど", "hunum:激", "hunum:怒", "read:騒ぐ|さわぐ", "hunum:騒", "hunum:家", "hunum:見"]);
    // 저장하지 않은 새 카드이고 덱 태그가 붙어 있다
    expect(cs[0]).toMatchObject({ interval: 0, tags: ["text:a.txt"] });
    expect(await getCards(dataDir)).toEqual([]);
  });

  it("text: 배운 카드는 시기가 될 때만 나온다", async () => {
    await review(dataDir, { key: "hunum:激", result: 2, ms: 1000, typed: "1" }, NOON);
    await addCards(dataDir, [{ key: "hunum:怒", tags: ["text:a.txt"] }], NOON);
    await review(dataDir, { key: "hunum:怒", result: 0, ms: 1000, typed: "2" }, NOON);
    const cs = await run("text:a.txt", at(11), 3);
    // 틀린 怒(시기 됨) 먼저, 맞힌 激(내일)은 빠진다
    expect(keys(cs)).toEqual(["hunum:怒", "read:激怒|げきど", "read:騒ぐ|さわぐ"]);
  });

  it("kanken:<급>·grade:<학년> — 범위의 새 한자, 하루 NEW_PER_DAY개까지", async () => {
    expect(keys(await run("kanken:9"))).toEqual(["hunum:家", "hunum:間"]);
    expect(keys(await run("kanken:준2"))).toEqual(["hunum:渦", "hunum:匂"]);
    expect(keys(await run("grade:7"))).toEqual(["hunum:騒", "hunum:怒", "hunum:渦", "hunum:匂"]);
    // 오늘 kanken:9로 NEW_PER_DAY개를 새로 배웠으면 더 섞지 않는다
    const fake = [..."一二三四五六七八九十百千"].slice(0, NEW_PER_DAY).map((c) => `hunum:${c}`);
    await addCards(dataDir, fake.map((key) => ({ key, tags: ["kanken:9"] })), NOON);
    for (const key of fake) await review(dataDir, { key, result: 2, ms: 1, typed: "" }, NOON);
    expect(await run("kanken:9", at(1))).toEqual([]);
    // 다음 날이면 어제 배운 카드(시기 됨)와 새 카드를 다시
    expect(keys(await run("kanken:9", new Date(2026, 11, 9, 12)))).toEqual([...fake, "hunum:家", "hunum:間"]);
    expect(parseKanken("2.5")).toBe(2.5);
    await expect(run("kanken:11")).rejects.toThrow("한검 급수");
    await expect(run("grade:0")).rejects.toThrow("학년");
  });

  it("missed — 최근 7일 안에 틀린 카드, 가장 최근 것부터", async () => {
    await review(dataDir, { key: "read:天気|てんき", result: 0, ms: 1, typed: "" }, new Date(NOON.getTime() - 8 * 86400000));
    await review(dataDir, { key: "read:価格|かかく", result: 0, ms: 1, typed: "" }, at(-30));
    await review(dataDir, { key: "hunum:家", result: 0, ms: 1, typed: "" }, at(-10));
    await review(dataDir, { key: "hunum:見", result: 2, ms: 1, typed: "" }, at(-5));
    await addCards(dataDir, [{ key: "read:騒ぐ|さわぐ", tags: ["missed"] }], at(-60));
    expect(keys(await run("missed"))).toEqual(["hunum:家", "read:価格|かかく", "read:騒ぐ|さわぐ"]);
  });

  it("vocab — 단어장에 남은 단어의 'vocab' 태그 카드 중 시기가 된 것", async () => {
    await addWord(dataDir, { key: "激怒|げきど" }, { now: NOON, lookupMeaning: () => "격노" });
    // 단어장에서 뺀 단어의 카드는 태그가 남아도 덱에 나오지 않는다(T19)
    await addCards(dataDir, [{ key: "read:騒ぐ|さわぐ", tags: ["vocab"] }, { key: "hunum:家" }], NOON);
    expect(keys(await run("vocab")).sort()).toEqual(["meaning:激怒|げきど", "read:激怒|げきど", "write:激怒|げきど"]);
    expect(Object.keys(decks)).toEqual(expect.arrayContaining(["due", "tag", "vocab", "missed", "text", "kanken", "grade"]));
  });
});

describe("/api/study/next", () => {
  const mk = () => createApp({ ...DEFAULT_CONFIG, textsDir, dataDir });
  type Next = { deck: string; questions: Question[]; usualKpm: { romaji: number; ime: number }; dict: boolean; hint: string | null; skipped: number };

  it("text 덱의 문제: hunum은 네 지문, 답하면 덱 태그와 함께 저장된다", async () => {
    const app = mk();
    const res = await app.request(`/api/study/next?deck=${encodeURIComponent("text:a.txt")}&seed=1`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Next;
    expect(body).toMatchObject({ deck: "text:a.txt", dict: true, hint: null, skipped: 0 });
    expect(body.questions).toHaveLength(7);
    const h = body.questions.find((q) => q.key === "hunum:激")!;
    expect(h.choices).toHaveLength(4);
    expect(h.choices![h.answerIndex!]).toBe("격할 격");
    expect(h).toMatchObject({ stored: false, tags: ["text:a.txt"] });
    const r = body.questions.find((q) => q.key === "read:激怒|げきど")!;
    expect(r).toMatchObject({ prompt: "激怒", answer: "げきど" });
    expect(r.kanji.map((k) => k.hunum)).toEqual(["격할 격", "성낼 노"]);

    const post = await app.request("/api/study/review", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key: "hunum:激", result: 2, ms: 1200, typed: "3", tags: h.tags }),
    });
    expect(post.status).toBe(200);
    expect(await post.json()).toMatchObject({ key: "hunum:激", reps: 1, tags: ["text:a.txt"] });
  });

  it("meaning·write 문제와 평소 kpm", async () => {
    await addCards(dataDir, ["meaning:激怒|げきど", "write:騒音|そうおん", "read:騒ぐ|さわぐ"].map((key) => ({ key })), at(-1));
    const rec = (input: string, kpm: number) => JSON.stringify({ input, kpm, lines_done: 3 });
    await writeFile(join(dataDir, "results.jsonl"), [rec("romaji", 200), rec("romaji", 300), rec("romaji", 250), rec("ime", 120), "{깨짐"].join("\n") + "\n");
    expect(await usualKpm(dataDir)).toEqual({ romaji: 250, ime: 120 });
    const body = (await (await mk().request("/api/study/next?seed=3")).json()) as Next;
    const m = body.questions.find((q) => q.kind === "meaning")!;
    expect(m.answer).toBe("rage; fury");
    expect(m.choices!.sort()).toEqual(["noise", "rage; fury", "to make noise"]);
    const w = body.questions.find((q) => q.kind === "write")!;
    expect(w).toMatchObject({ prompt: "そうおん", sub: "noise", answer: "騒音", stored: true });
    expect(body.usualKpm).toEqual({ romaji: 250, ime: 120 });
  });

  it("사전이 없으면 범위 덱은 비고 가져오기 안내를 준다", async () => {
    await rm(join(dataDir, "dict"), { recursive: true, force: true });
    const body = (await (await mk().request("/api/study/next?deck=kanken:9")).json()) as Next;
    expect(body).toMatchObject({ dict: false, questions: [] });
    expect(body.hint).toContain("import:dict");
    const bad = await mk().request("/api/study/next?deck=nope");
    expect(bad.status).toBe(400);
  });
});
