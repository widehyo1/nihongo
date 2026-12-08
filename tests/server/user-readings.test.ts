import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Line, type Segment, parseLine } from "../../src/core/text.ts";
import { createApp } from "../../src/server/app.ts";
import { DEFAULT_CONFIG } from "../../src/server/config.ts";
import { fillLine, kuromojiProvider } from "../../src/server/reading.ts";
import { anchorEdits, findSameRanges } from "../../src/server/readingEdits.ts";
import { compileUserDict, loadUserDict, setUserReading, validateSurface } from "../../src/server/userReadings.ts";

const show = (segs: Segment[]) => segs.map((s) => (s.ruby ? `${s.surface}(${s.reading})` : s.surface)).join("");

describe("사용자 읽기 사전: 형식과 검사", () => {
  it("잘못된 항목은 버리고 가타카나 읽기는 히라가나로", () => {
    const d = compileUserDict({ 今日: "コンニチ", abc: "あ", 明日: "abc", 八日: "ようか" });
    expect([...d.entries]).toEqual([
      ["今日", "こんにち"],
      ["八日", "ようか"],
    ]);
    expect(compileUserDict({}).hash).not.toBe(d.hash);
  });
  it("표기는 한자가 있어야 하고 공백은 안 된다", () => {
    expect(validateSurface(" 今日 ")).toBe("今日");
    expect(() => validateSurface("きょう")).toThrow();
    expect(() => validateSurface("今 日")).toThrow();
    expect(() => validateSurface("")).toThrow();
  });
  it("파일이 없으면 빈 사전, 쓰면 다시 읽고 해시가 바뀐다", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nihongo-ur-"));
    try {
      const empty = await loadUserDict(dir);
      expect(empty.entries.size).toBe(0);
      const d = await setUserReading(dir, "今日", "こんにち");
      expect(d.hash).not.toBe(empty.hash);
      expect(JSON.parse(await readFile(join(dir, "user-readings.json"), "utf8"))).toEqual({ 今日: "こんにち" });
      expect((await setUserReading(dir, "今日", null)).entries.size).toBe(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("fillLine: 루비 > 줄 읽기 > 사용자 읽기 사전 > kuromoji", () => {
  it("사용자 사전이 kuromoji보다 먼저 적용된다", async () => {
    const provider = await kuromojiProvider();
    const userDict = compileUserDict({ 今日: "こんにち" });
    expect(show(fillLine(parseLine("今日は良い天気です。"), { provider, userDict }))).toBe("今日(こんにち)は良(よ)い天気(てんき)です。");
  });
  it("글자마다 나뉘던 한자를 한 덩어리로 읽는다(八日 → ようか)", async () => {
    const provider = await kuromojiProvider();
    const userDict = compileUserDict({ 八日: "ようか" });
    expect(show(fillLine(parseLine("八日に会う"), { provider, userDict }))).toBe("八日(ようか)に会(あ)う");
  });
  it("토큰 경계가 아닌 부분 일치는 쓰지 않는다", async () => {
    const provider = await kuromojiProvider();
    const userDict = compileUserDict({ 本語: "ほんご" });
    expect(show(fillLine(parseLine("日本語"), { provider, userDict }))).toBe("日本語(にほんご)");
  });
  it("줄 읽기와 루비가 사용자 사전보다 우선한다", async () => {
    const provider = await kuromojiProvider();
    const userDict = compileUserDict({ 今日: "こんにち", 明日: "みょうにち" });
    expect(show(fillLine(parseLine("今日は"), { lineReading: "きょうは", provider, userDict }))).toBe("今日(きょう)は");
    expect(show(fillLine(parseLine("明日＜あした＞と今日"), { provider, userDict }))).toBe("明日(あした)と今日(こんにち)");
  });
  it("provider가 없어도 사용자 사전만으로 채운다(앞뒤에 한자가 붙으면 안 함)", () => {
    const userDict = compileUserDict({ 今日: "きょう" });
    expect(show(fillLine(parseLine("今日は"), { userDict }))).toBe("今日(きょう)は");
    expect(show(fillLine(parseLine("今日中"), { userDict }))).toBe("今日中");
  });
});

describe("anchorEdits / findSameRanges", () => {
  const line = (s: string): Line => ({ segments: parseLine(s) });
  it("닻이 없으면 붙이고, 기본 줄의 경계가 바뀌면 닻으로 다시 찾는다", () => {
    const before = [line("八日は晴れ")];
    const [e] = anchorEdits(before, [{ line: 0, start: 2, end: 3, reading: "わ" }]);
    expect(e).toEqual({ line: 0, start: 2, end: 3, reading: "わ", at: 2, surface: "は" });
    // 八日이 한 Segment가 되면 は는 1번째
    const after = [{ segments: [{ surface: "八日", reading: "ようか", ruby: true, auto: true }, ...parseLine("は晴れ")] }];
    expect(anchorEdits(after, [e!])[0]).toMatchObject({ start: 1, end: 2 });
    // 닻 위치에 Segment 경계가 없으면 stale(적용하지 않음)
    const stale = anchorEdits(after, [{ line: 0, start: 1, end: 2, reading: "か", at: 1, surface: "日" }])[0]!;
    expect(stale.stale).toBe(true);
  });
  it("같은 표기의 Segment 범위를 찾고 본문 루비는 뺀다", () => {
    const base = [line("今日は良い"), line("今日＜きょう＞と良い日")];
    expect(findSameRanges(base, 0, 3, 5)).toEqual({
      surface: "良い",
      ranges: [
        { line: 0, start: 3, end: 5 },
        { line: 1, start: 2, end: 4 },
      ],
    });
    // 1번 줄의 今日는 본문 루비라 빠진다(0번 줄은 Segment가 今/日로 나뉘어 있어 범위 0..2)
    expect(findSameRanges(base, 0, 0, 2).ranges).toEqual([{ line: 0, start: 0, end: 2 }]);
  });
});

describe("API: 사용자 읽기 사전과 같은 단어 고치기", () => {
  let dir = "";
  let app: ReturnType<typeof createApp>;
  type Body = { sha1: string; lines: Line[]; changed?: number };
  const get = async (id: string) => (await (await app.request(`/api/texts/${encodeURIComponent(id)}`)).json()) as Body;
  const json = (method: string, body: unknown) => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const rubyOf = (b: Body, li: number, surface: string) => b.lines[li]!.segments.find((s) => s.surface === surface);

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "nihongo-ur-api-"));
    await mkdir(join(dir, "texts"));
    await writeFile(join(dir, "texts", "a.txt"), "今日は晴れ。\n明日も今日も。\n");
    await writeFile(join(dir, "texts", "b.txt"), "今日の空。\n");
    app = createApp({ ...DEFAULT_CONFIG, textsDir: join(dir, "texts"), dataDir: join(dir, "data") });
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("사전을 저장하면 읽기 캐시가 바뀌어 모든 글에 적용되고, 고친 편집은 유지된다", async () => {
    const a0 = await get("a.txt");
    expect(rubyOf(a0, 0, "今日")?.reading).toBe("きょう");
    // a.txt 0번 줄의 晴 읽기를 고쳐 둔다
    const hare = a0.lines[0]!.segments.find((s) => s.surface === "晴")!;
    const put = await app.request(
      `/api/texts/a.txt/reading`,
      json("PUT", { sha1: a0.sha1, line: 0, start: hare.span![0], end: hare.span![1], reading: "ば" }),
    );
    expect(put.status).toBe(200);

    const res = await app.request(`/api/words/user-readings`, json("PUT", { surface: "今日", reading: "コンニチ" }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { entries: unknown }).entries).toEqual({ 今日: "こんにち" });

    const a1 = await get("a.txt");
    expect(rubyOf(a1, 0, "今日")?.reading).toBe("こんにち");
    expect(rubyOf(a1, 1, "今日")?.reading).toBe("こんにち");
    expect(rubyOf(a1, 0, "晴")).toMatchObject({ reading: "ば", user: true });
    expect(rubyOf(await get("b.txt"), 0, "今日")?.reading).toBe("こんにち");

    // 지우면 원래대로
    await app.request(`/api/words/user-readings`, json("PUT", { surface: "今日", reading: null }));
    expect(rubyOf(await get("a.txt"), 0, "今日")?.reading).toBe("きょう");
    expect(((await (await app.request(`/api/words/user-readings`)).json()) as { entries: unknown }).entries).toEqual({});
  });

  it("잘못된 표기·읽기는 400", async () => {
    for (const bad of [{ surface: "きょう", reading: "きょう" }, { surface: "今日", reading: "kyou" }, { reading: "あ" }]) {
      expect((await app.request(`/api/words/user-readings`, json("PUT", bad))).status, JSON.stringify(bad)).toBe(400);
    }
  });

  it("GET /api/words/same: 같은 단어의 다른 자리, POST: 모두 고치기", async () => {
    const a = await get("a.txt");
    const seg = rubyOf(a, 0, "今日")!;
    const q = `id=a.txt&line=0&start=${seg.span![0]}&end=${seg.span![1]}`;
    const same = (await (await app.request(`/api/words/same?${q}`)).json()) as { surface: string; matches: { line: number; reading: string }[] };
    expect(same.surface).toBe("今日");
    expect(same.matches).toEqual([expect.objectContaining({ line: 1, reading: "きょう" })]);

    const res = await app.request(
      `/api/words/same?id=a.txt`,
      json("POST", { sha1: a.sha1, line: 0, start: seg.span![0], end: seg.span![1], reading: "こんにち" }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Body;
    expect(body.changed).toBe(2);
    expect(rubyOf(body, 0, "今日")).toMatchObject({ reading: "こんにち", user: true });
    expect(rubyOf(body, 1, "今日")).toMatchObject({ reading: "こんにち", user: true });
    // 다른 글은 그대로(사전에 저장하지 않았다)
    expect(rubyOf(await get("b.txt"), 0, "今日")?.reading).toBe("きょう");

    const conflict = await app.request(`/api/words/same?id=a.txt`, json("POST", { sha1: "x", line: 0, start: 0, end: 1, reading: "あ" }));
    expect(conflict.status).toBe(409);
    expect((await app.request(`/api/words/same?id=a.txt&line=0&start=3&end=1`)).status).toBe(400);
  });
});
