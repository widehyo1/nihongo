import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.ts";
import { DEFAULT_CONFIG } from "../../src/server/config.ts";
import { readMeta, writeMeta } from "../../src/server/meta.ts";
import type { Line } from "../../src/core/text.ts";

const ROOT = fileURLToPath(new URL("../fixtures/texts", import.meta.url));
let dataDir = "";
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "nihongo-data-"));
  app = createApp({ ...DEFAULT_CONFIG, textsDir: ROOT, dataDir });
});
afterAll(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

const url = (id: string) => `/api/texts/${encodeURIComponent(id)}`;

describe("GET /api/texts", () => {
  it("글 목록", async () => {
    const res = await app.request("/api/texts");
    expect(res.status).toBe(200);
    const list = (await res.json()) as { id: string }[];
    expect(list.map((t) => t.id)).toContain("天気.txt");
  });
});

describe("GET /api/texts/:id", () => {
  it("읽기를 채운 줄을 돌려주고 캐시를 남긴다", async () => {
    const res = await app.request(url("天気.txt"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { title: string; sha1: string; lines: Line[] };
    expect(body.title).toBe("今日の天気");
    const first = body.lines[0]!.segments;
    expect(first.find((s) => s.surface === "今日")?.reading).toBe("きょう");
    const second = body.lines[1]!.segments;
    expect(second[0]).toEqual({ surface: "明日", reading: "あした", ruby: true, span: [0, 1] });
    expect(await readdir(join(dataDir, "readings"))).toEqual([`${body.sha1}.json`]);
  });

  it("하위 폴더 경로도 받는다", async () => {
    const res = await app.request(url("sub/シフトJIS.txt"));
    expect(res.status).toBe(200);
  });

  it("디렉터리 밖 경로는 400, 없는 파일은 404", async () => {
    expect((await app.request(url("../secret.txt"))).status).toBe(400);
    expect((await app.request(url("link.txt"))).status).toBe(400);
    expect((await app.request(url("없음.txt"))).status).toBe(404);
  });
});

describe("POST /api/results와 목록 요약", () => {
  it("기록을 저장하면 목록에 최고 기록과 이어 칠 위치가 나온다", async () => {
    const t = (await (await app.request(url("天気.txt"))).json()) as { sha1: string };
    const body = {
      ts: new Date().toISOString(), text: "天気.txt", text_sha1: t.sha1, mode: "free", input: "romaji",
      from_line: 0, next_line: 1, completed: false, elapsed_ms: 30000, kpm: 210, cpm: 90, accuracy: 96.5,
      lines_done: 1, typos: {},
    };
    const res = await app.request("/api/results", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
    expect(res.status).toBe(201);
    const list = (await (await app.request("/api/texts")).json()) as { id: string; best?: { kpm: number }; resumeLine?: number; plays?: number }[];
    const e = list.find((x) => x.id === "天気.txt")!;
    expect(e).toMatchObject({ best: { kpm: 210 }, resumeLine: 1, plays: 1 });
  });

  it("형식이 틀린 기록은 400", async () => {
    const res = await app.request("/api/results", { method: "POST", body: "{}", headers: { "content-type": "application/json" } });
    expect(res.status).toBe(400);
  });
});

describe("PUT /api/texts/:id/reading", () => {
  const put = (id: string, body: unknown) =>
    app.request(`/api/texts/${encodeURIComponent(id)}/reading`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  type Body = { sha1: string; lines: Line[] };
  const get = async (id: string) => (await (await app.request(url(id))).json()) as Body;

  it("범위를 합쳐 읽기를 고치고, 다시 열어도 유지되며, 원래대로 되돌릴 수 있다", async () => {
    const t = await get("天気.txt");
    const segs = t.lines[0]!.segments;
    const ra = segs.findIndex((s) => s.surface === "良");
    expect(segs[ra + 1]!.surface).toBe("い");
    const res = await put("天気.txt", { sha1: t.sha1, line: 0, start: ra, end: ra + 2, reading: "ヨイ" });
    expect(res.status).toBe(200);
    const again = await get("天気.txt");
    const merged = again.lines[0]!.segments.find((s) => s.surface === "良い");
    expect(merged).toMatchObject({ reading: "よい", ruby: true, user: true, span: [ra, ra + 2] });

    await put("天気.txt", { sha1: t.sha1, line: 0, start: ra, end: ra + 1, reading: null });
    expect((await get("天気.txt")).lines[0]!.segments.some((s) => s.user)).toBe(false);
  });

  it("글이 바뀌었으면(sha1 다름) 409, 잘못된 읽기·범위는 400", async () => {
    const t = await get("天気.txt");
    expect((await put("天気.txt", { sha1: "x", line: 0, start: 0, end: 1, reading: "あ" })).status).toBe(409);
    expect((await put("天気.txt", { sha1: t.sha1, line: 0, start: 0, end: 1, reading: "abc" })).status).toBe(400);
    expect((await put("天気.txt", { sha1: t.sha1, line: 9, start: 0, end: 1, reading: "あ" })).status).toBe(400);
    expect((await put("天気.txt", { sha1: t.sha1, line: 0, start: 2, end: 2, reading: "あ" })).status).toBe(400);
  });
});

describe("GET/PUT /api/text-raw", () => {
  it("원문을 읽고 저장하며(sha1 갱신·루비 반영·메타 유지), 충돌은 409, 빈 본문은 400", async () => {
    const tmpTexts = await mkdtemp(join(tmpdir(), "nihongo-raw-texts-"));
    const tmpData = await mkdtemp(join(tmpdir(), "nihongo-raw-data-"));
    try {
      await writeFile(join(tmpTexts, "song.txt"), "# 元の曲\n星（ほし）が光る\n");
      const localApp = createApp({ ...DEFAULT_CONFIG, textsDir: tmpTexts, dataDir: tmpData });

      const getRes = await localApp.request("/api/text-raw?id=song.txt");
      expect(getRes.status).toBe(200);
      const before = (await getRes.json()) as { id: string; title: string; sha1: string; raw: string };
      expect(before.title).toBe("元の曲");
      expect(before.raw).toBe("# 元の曲\n星（ほし）が光る\n");

      // 기존 메타데이터가 있으면 새 sha1로 이어진다
      await writeMeta(tmpData, {
        version: 1,
        sha1: before.sha1,
        textId: "song.txt",
        source: "vocadb",
        vocadbSongId: 123,
        importedAt: new Date().toISOString(),
        tags: [],
      });

      const put = (body: unknown) =>
        localApp.request("/api/text-raw?id=song.txt", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });

      expect((await put({ sha1: "wrong", raw: "# 元の曲\n星＜ほし＞が光る\n" })).status).toBe(409);
      expect((await put({ sha1: before.sha1, raw: "   \n" })).status).toBe(400);
      expect((await put({ sha1: before.sha1, raw: "# 題名だけ\n" })).status).toBe(400);

      const saveRes = await put({ sha1: before.sha1, raw: "# 新しい曲\n星＜ほし＞が光る" });
      expect(saveRes.status).toBe(200);
      const after = (await saveRes.json()) as { title: string; sha1: string; raw: string; lines: Line[] };
      expect(after.title).toBe("新しい曲");
      expect(after.sha1).not.toBe(before.sha1);
      expect(after.raw).toBe("# 新しい曲\n星＜ほし＞が光る\n");
      expect(after.lines[0]!.segments[0]).toMatchObject({ surface: "星", reading: "ほし", ruby: true });
      expect(await readFile(join(tmpTexts, "song.txt"), "utf8")).toBe("# 新しい曲\n星＜ほし＞が光る\n");

      const nextMeta = await readMeta(tmpData, after.sha1);
      expect(nextMeta).toMatchObject({ sha1: after.sha1, vocadbSongId: 123, title: "新しい曲" });
    } finally {
      await rm(tmpTexts, { recursive: true, force: true });
      await rm(tmpData, { recursive: true, force: true });
    }
  });
});
