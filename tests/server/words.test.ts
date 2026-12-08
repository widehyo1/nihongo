import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseDocument } from "../../src/core/text.ts";
import { createApp } from "../../src/server/app.ts";
import { DEFAULT_CONFIG } from "../../src/server/config.ts";
import { kuromojiProvider } from "../../src/server/reading.ts";
import { analyzeText, buildIndex, wordAt } from "../../src/server/wordIndex.ts";

let dir = "";
let textsDir = "";
let dataDir = "";
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nihongo-words-"));
  textsDir = join(dir, "texts");
  dataDir = join(dir, "data");
  await mkdir(join(textsDir, "sub"), { recursive: true });
  await writeFile(join(textsDir, "a.txt"), "# 走る\nメロスは走った。\n友は走れと言った。\n");
  await writeFile(join(textsDir, "sub", "b.txt"), "今日も走る。\n");
  app = createApp({ ...DEFAULT_CONFIG, textsDir, dataDir });
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("analyzeText: 단어 열쇠 '기본형|읽기'", () => {
  it("활용형은 기본형과 기본형의 읽기로 묶는다", async () => {
    const p = await kuromojiProvider();
    const ws = analyzeText("友は走れと言った。", p);
    const run = ws.find((w) => w.surface === "走れ")!;
    expect(run).toMatchObject({ key: "走る|はしる", basic: "走る", reading: "はしる", pos: "動詞", start: 2, end: 4 });
    expect(ws.find((w) => w.surface === "言っ")?.key).toBe("言う|いう");
    // 기호(。)는 빠진다
    expect(ws.some((w) => w.surface === "。")).toBe(false);
  });

  it("basic_form이 없는 provider면 표면형과 그 읽기를 쓴다", () => {
    const fake = { name: "fake", tokenize: (t: string) => [{ surface: t, reading: "テスト" }] };
    expect(analyzeText("試験", fake)[0]!.key).toBe("試験|てすと");
  });

  it("읽기가 없는 반각 가타카나(ｿﾝﾅ)는 히라가나 읽기로 묶는다", () => {
    const fake = { name: "fake", tokenize: (t: string) => [{ surface: t }] };
    expect(analyzeText("ｿﾝﾅ", fake)[0]!.key).toBe("ｿﾝﾅ|そんな");
  });
});

describe("buildIndex / wordAt", () => {
  it("단어 열쇠 → 줄 번호·표면형, 위치로 단어 찾기", async () => {
    const p = await kuromojiProvider();
    const doc = parseDocument("メロスは走った。\n友は走れと言った。\n", "t");
    const idx = buildIndex({ id: "t.txt", doc, sha1: "x", readingLines: null }, p);
    expect(idx.words["走る|はしる"]).toMatchObject({ lines: [0, 1], count: 2, surfaces: ["走っ", "走れ"] });
    expect(wordAt(idx, 1, 3)).toMatchObject({ key: "走る|はしる", start: 2, end: 4 });
    expect(wordAt(idx, 1, 99)).toBeNull();
    expect(wordAt(idx, 9, 0)).toBeNull();
  });
});

describe("/api/words", () => {
  it("글의 단어 목록을 돌려주고 dataDir/index/<sha1>.json에 색인을 남긴다", async () => {
    const res = await app.request(`/api/words?id=${encodeURIComponent("a.txt")}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { sha1: string; words: { key: string; lines: number[]; pos: string }[] };
    expect(body.words.find((w) => w.key === "走る|はしる")?.lines).toEqual([0, 1]);
    expect(await readdir(join(dataDir, "index"))).toContain(`${body.sha1}.json`);
    const saved = JSON.parse(await readFile(join(dataDir, "index", `${body.sha1}.json`), "utf8"));
    expect(saved.words["走る|はしる"].surfaces).toEqual(["走っ", "走れ"]);

    const content = (await (await app.request(`/api/words?id=a.txt&content=1`)).json()) as typeof body;
    expect(content.words.some((w) => w.pos === "助詞")).toBe(false);
    expect(body.words.some((w) => w.pos === "助詞")).toBe(true);
  });

  it("글 내용이 바뀌면(sha1) 색인을 다시 만든다", async () => {
    await writeFile(join(textsDir, "c.txt"), "犬が走る。\n");
    const first = (await (await app.request(`/api/words?id=c.txt`)).json()) as { sha1: string; words: { key: string }[] };
    await writeFile(join(textsDir, "c.txt"), "猫が歩く。\n");
    const second = (await (await app.request(`/api/words?id=c.txt`)).json()) as typeof first;
    expect(second.sha1).not.toBe(first.sha1);
    expect(second.words.map((w) => w.key)).toContain("歩く|あるく");
    expect(second.words.map((w) => w.key)).not.toContain("走る|はしる");
    await rm(join(textsDir, "c.txt"));
  });

  it("/api/words/at: 그 줄 그 위치의 단어", async () => {
    const res = await app.request(`/api/words/at?id=a.txt&line=1&offset=2`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ line: 1, word: { key: "走る|はしる", start: 2, end: 4 } });
    const none = (await (await app.request(`/api/words/at?id=a.txt&line=0&offset=7`)).json()) as { word: unknown };
    expect(none.word).toBeNull(); // 。
    expect((await app.request(`/api/words/at?id=a.txt&line=5&offset=0`)).status).toBe(400);
    expect((await app.request(`/api/words/at?id=a.txt&line=x&offset=0`)).status).toBe(400);
    expect((await app.request(`/api/words/at?id=none.txt&line=0&offset=0`)).status).toBe(404);
  });

  it("/api/words/where: 그 단어가 나온 글·줄", async () => {
    const res = await app.request(`/api/words/where?key=${encodeURIComponent("走る|はしる")}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { texts: { id: string; lines: number[]; surfaces: string[] }[] };
    expect(body.texts.map((t) => [t.id, t.lines])).toEqual([
      ["a.txt", [0, 1]],
      ["sub/b.txt", [0]],
    ]);
    expect((await app.request(`/api/words/where?key=x`)).status).toBe(400);
  });

  it("id가 없거나 글 밖 경로면 400", async () => {
    expect((await app.request(`/api/words`)).status).toBe(400);
    expect((await app.request(`/api/words?id=${encodeURIComponent("../x.txt")}`)).status).toBe(400);
  });
});
