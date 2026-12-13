import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.ts";
import { DEFAULT_CONFIG } from "../../src/server/config.ts";
import { closeDicts, importDict } from "../../src/server/dict/index.ts";
import { addCards } from "../../src/server/cards.ts";
import { masteryByChar } from "../../src/server/ext/dict.ts";

const FIX = join(import.meta.dirname, "../fixtures/dict");
const f = (n: string) => join(FIX, n);

let dir = "";
let textsDir = "";
let dataDir = "";
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nihongo-dict-api-"));
  textsDir = join(dir, "texts");
  dataDir = join(dir, "data");
  await mkdir(textsDir, { recursive: true });
  await writeFile(join(textsDir, "melos.txt"), "# 走れメロス\nメロスは激怒した。\n村は騒がしい。\n");
  await writeFile(join(textsDir, "b.txt"), "今日も激怒した。\n");
  await importDict(dataDir, { ja: f("jawiki.jsonl"), ko: f("kowiki.jsonl"), jmdict: f("jmdict.json.zip"), kanji: f("kanji.zip") });
  app = createApp({ ...DEFAULT_CONFIG, textsDir, dataDir });
});
afterAll(async () => {
  closeDicts();
  await rm(dir, { recursive: true, force: true });
});

const get = async (url: string) => {
  const res = await app.request(url);
  return { status: res.status, body: (await res.json()) as Record<string, any> };
};

describe("사전 없음 (05 §2.4)", () => {
  it("503과 가져오기 안내", async () => {
    const empty = createApp({ ...DEFAULT_CONFIG, textsDir, dataDir: join(dir, "nodata") });
    for (const url of ["/api/dict/word?word=激怒", "/api/kanji", "/api/dict/kanji?char=激"]) {
      const res = await empty.request(url);
      expect(res.status).toBe(503);
      const b = (await res.json()) as { needImport: boolean; error: string; hint: string };
      expect(b.needImport).toBe(true);
      expect(b.error).toContain("내려받으세요");
      expect(b.hint).toContain("사전 내려받기");
    }
    const st = (await (await empty.request("/api/dict/status")).json()) as { ready: boolean };
    expect(st.ready).toBe(false);
  });
});

describe("GET /api/dict/word", () => {
  it("일일·일한·일영 뜻, 출처, 한자 훈음, 나온 내 글", async () => {
    const { status, body } = await get(`/api/dict/word?word=${encodeURIComponent("激怒")}`);
    expect(status).toBe(200);
    expect(body.results.map((r: any) => r.source.kind)).toEqual(["일일", "일한", "일영"]);
    expect(body.results[0].entries[0].senses[0]).toBe("激しく怒ること。");
    expect(body.results[0].source.license).toBe("CC BY-SA 4.0");
    expect(body.kanji.map((k: any) => `${k.char} ${k.hunum[0]}`)).toEqual(["激 격할 격", "怒 성낼 노"]);
    // 읽기를 주지 않으면 kuromoji 읽기로 열쇠를 만든다
    expect(body.reading).toBe("げきど");
    expect(body.key).toBe("激怒|げきど");
    expect(body.pos).toBe("名詞");
    expect(body.texts.map((t: any) => t.id).sort()).toEqual(["b.txt", "melos.txt"]);
    expect(body.texts.find((t: any) => t.id === "melos.txt").lines).toEqual([0]);
  });

  it("읽기(가타카나)를 주면 히라가나 열쇠, texts=0이면 글을 찾지 않는다", async () => {
    const { body } = await get(`/api/dict/word?word=${encodeURIComponent("激怒")}&reading=${encodeURIComponent("ゲキド")}&texts=0`);
    expect(body.key).toBe("激怒|げきど");
    expect(body.texts).toEqual([]);
  });

  it("word가 없으면 400", async () => {
    expect((await get("/api/dict/word")).status).toBe(400);
  });
});

describe("GET /api/dict/kanji", () => {
  it("카드: 훈음·음훈·급수, 단어, 내 글 문장", async () => {
    const { status, body } = await get(`/api/dict/kanji?char=${encodeURIComponent("騒")}`);
    expect(status).toBe(200);
    expect(body.kanji).toMatchObject({ char: "騒", korean: "騷", kun: ["さわぐ"], kanken: 4, grade: 7 });
    expect(body.words.map((w: any) => w.word)).toEqual(["騒ぐ", "騒音"]);
    expect(body.sentences).toEqual([{ id: "melos.txt", title: "走れメロス", line: 1, text: "村は騒がしい。" }]);
    expect(body.mastery).toBeNull();
    expect(body.source.license).toContain("개인용");
  });

  it("표에 없는 글자는 404, 한자가 아니면 400", async () => {
    expect((await get(`/api/dict/kanji?char=${encodeURIComponent("猫")}`)).status).toBe(404);
    expect((await get(`/api/dict/kanji?char=ab`)).status).toBe(400);
  });
});

describe("GET /api/kanji", () => {
  it("2136자 요약(여기서는 fixture 8자), 10급부터, 카드가 있으면 숙련도", async () => {
    await addCards(dataDir, [{ key: "hunum:見" }]);
    const { body } = await get("/api/kanji");
    expect(body.kanji).toHaveLength(8);
    expect(body.kanji[0]).toMatchObject({ char: "見", kanken: 10, mastery: 0 });
    expect(body.kanji.find((k: any) => k.char === "騒").mastery).toBeNull();
    expect(Object.keys(body.kanji[0]).sort()).toEqual(["char", "eum", "grade", "hunum", "kanken", "korean", "mastery"]);
  });

  it("숙련도는 그 글자가 든 카드의 평균", () => {
    const base = { added: "", due: "", ease: 2.5, reps: 0, lapses: 0 };
    const m = masteryByChar([
      { ...base, key: "hunum:見", kind: "hunum", interval: 21, last: "x" },
      { ...base, key: "read:見物|けんぶつ", kind: "read", interval: 0 },
    ]);
    expect(m.get("見")).toBe(0.5);
    expect(m.get("物")).toBe(0);
  });
});

describe("POST /api/dict/split", () => {
  it("뜻풀이를 단어로 나눈다(기호는 뺀다)", async () => {
    const res = await app.request("/api/dict/split", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ texts: ["激しく怒ること。"] }),
    });
    const b = (await res.json()) as { tokens: { surface: string; basic: string; start: number }[][] };
    expect(b.tokens[0]!.map((t) => t.surface)).toContain("怒る");
    expect(b.tokens[0]!.find((t) => t.surface === "激しく")).toMatchObject({ basic: "激しい", start: 0 });
    expect(b.tokens[0]!.some((t) => t.surface === "。")).toBe(false);
    const bad = await app.request("/api/dict/split", { method: "POST", body: JSON.stringify({ texts: [1] }) });
    expect(bad.status).toBe(400);
  });
});

describe("POST /api/dict/kanji/import", () => {
  it("zip 파일 업로드로 상용한자 표를 넣고 바로 조회된다", async () => {
    const freshData = join(dir, "kanji-upload-fresh");
    const freshApp = createApp({ ...DEFAULT_CONFIG, textsDir, dataDir: freshData });
    const bytes = await readFile(f("kanji.zip"));
    const form = new FormData();
    form.append("file", new File([bytes], "kanji.zip", { type: "application/zip" }));
    const res = await freshApp.request("/api/dict/kanji/import", { method: "POST", body: form });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; count: number; meta: { file: string } };
    expect(body).toMatchObject({ ok: true, count: 8, meta: { file: "kanji.zip" } });

    const listRes = await freshApp.request("/api/kanji");
    expect(listRes.status).toBe(200);
    const list = (await listRes.json()) as { kanji: unknown[] };
    expect(list.kanji).toHaveLength(8);
  });

  it("기존 사전 항목은 유지한 채 상용한자만 추가한다", async () => {
    const partialData = join(dir, "kanji-upload-partial");
    await importDict(partialData, { ja: f("jawiki.jsonl") });
    const partialApp = createApp({ ...DEFAULT_CONFIG, textsDir, dataDir: partialData });
    const before = (await (await partialApp.request("/api/dict/status")).json()) as { kanji: number; counts: Record<string, number> };
    expect(before.kanji).toBe(0);
    expect(before.counts.jawiki).toBeGreaterThan(0);

    const bytes = await readFile(f("kanji.zip"));
    const form = new FormData();
    form.append("file", new File([bytes], "일본상용한자.zip"));
    const res = await partialApp.request("/api/dict/kanji/import", { method: "POST", body: form });
    expect(res.status).toBe(200);

    const after = (await (await partialApp.request("/api/dict/status")).json()) as { kanji: number; counts: Record<string, number> };
    expect(after.kanji).toBe(8);
    expect(after.counts.jawiki).toBe(before.counts.jawiki);
  });

  it("zip/xlsx가 아니거나 파일이 없으면 400, 빈 DB도 만들지 않는다", async () => {
    const badData = join(dir, "kanji-upload-bad");
    const badApp = createApp({ ...DEFAULT_CONFIG, textsDir, dataDir: badData });

    const emptyForm = new FormData();
    expect((await badApp.request("/api/dict/kanji/import", { method: "POST", body: emptyForm })).status).toBe(400);

    const badForm = new FormData();
    badForm.append("file", new File(["not a zip"], "wrong.txt"));
    const res = await badApp.request("/api/dict/kanji/import", { method: "POST", body: badForm });
    expect(res.status).toBe(400);
    const err = (await res.json()) as { error: string };
    expect(err.error).toContain("zip/xlsx");
    expect(((await (await badApp.request("/api/dict/status")).json()) as { ready: boolean }).ready).toBe(false);
  });
});
