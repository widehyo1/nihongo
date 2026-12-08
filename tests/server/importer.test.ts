import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createImporter, defaultLocation, safeFileName, safeFolder, safeSegment } from "../../src/server/ext/importer.ts";
import { type TextMeta, listMeta, readMeta, updateMeta, writeMeta } from "../../src/server/meta.ts";
import { type FetchLike, createVocaDbClient } from "../../src/server/vocadb.ts";

const ORIGINAL = {
  id: 8394,
  name: "千本桜",
  songType: "Original",
  artistString: "黒うさP feat. 初音ミク",
  artists: [
    { name: "黒うさP", categories: "Producer", isSupport: false },
    { name: "初音ミク", categories: "Vocalist", isSupport: false },
  ],
  lyrics: [
    { id: 3637, value: "大胆不敵 \r\n磊々落々（らいらいらくらく）反戦国家\r\n\r\n\r\n青藍(せいらん)の空", source: "KKBOX", url: "https://kkbox.test/1", translationType: "Original", cultureCodes: ["ja"] },
    { id: 3639, value: "translation", source: "x", url: "", translationType: "Translation", cultureCodes: ["en"] },
  ],
};
const COVER = { id: 15763, name: "千本桜", songType: "Cover", artistString: "黒うさP feat. ぐるたみん", originalVersionId: 8394, lyrics: [] };
const NOLYRICS = { id: 99, name: "無歌詞", songType: "Original", artistString: "誰かP feat. 初音ミク", lyrics: [] };
const SLASH = { ...ORIGINAL, id: 777, name: "A/B: C?", artistString: "P/Q feat. 初音ミク", artists: [] };

const calls: string[] = [];
const fake: FetchLike = async (url) => {
  const u = new URL(url);
  const routes: Record<string, unknown> = {
    "/api/songs": { items: [ORIGINAL, COVER, NOLYRICS], totalCount: 3 },
    "/api/songs/8394": ORIGINAL,
    "/api/songs/15763": COVER,
    "/api/songs/99": NOLYRICS,
    "/api/songs/777": SLASH,
    "/api/artists": { items: [{ id: 310, name: "黒うさP", artistType: "Producer", additionalNames: "WhiteFlame" }] },
  };
  calls.push(url);
  const body = routes[u.pathname];
  if (body === undefined) return new Response("", { status: 404 });
  return new Response(JSON.stringify(body), { status: 200 });
};

let tmp = "";
let textsDir = "";
let dataDir = "";
let app: Hono;

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "nihongo-import-"));
  textsDir = join(tmp, "texts");
  dataDir = join(tmp, "data");
  app = new Hono();
  createImporter({ client: createVocaDbClient({ fetch: fake }), now: () => new Date("2026-12-08T00:00:00Z") })(app, {
    paths: () => ({ textsDir, dataDir }),
    getProvider: async () => {
      throw new Error("쓰지 않음");
    },
  });
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

const post = (path: string, body: unknown) =>
  app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

type Preview = {
  raw: string;
  text: string;
  points: { line: number }[];
  title: string;
  producer: string;
  singers: string[];
  folder: string;
  name: string;
  id: string;
  exists: boolean;
  lyricsSong: { id: number };
  source: Record<string, unknown>;
};

describe("이름 정리", () => {
  it("못 쓰는 글자는 전각으로", () => {
    expect(safeSegment('A/B: C?*"<>|\\')).toBe("A／B： C？＊＂＜＞｜＼");
    expect(safeSegment("..숨김. ")).toBe("숨김");
    expect(safeSegment("  ")).toBe("무제");
    expect(safeFileName("x.reading")).toBe("x.reading_.txt");
    expect(safeFileName("曲.txt")).toBe("曲.txt");
  });
  it("폴더", () => {
    expect(safeFolder("vocaloid//P:Q/")).toBe("vocaloid/P：Q");
    expect(safeFolder("")).toBe("");
    expect(() => safeFolder("a/../b")).toThrow();
  });
  it("기본 위치 vocaloid/<P명>/<곡명>.txt", () => {
    expect(defaultLocation("千本桜", "黒うさP")).toEqual({ folder: "vocaloid/黒うさP", name: "千本桜.txt" });
    expect(defaultLocation("曲")).toEqual({ folder: "vocaloid", name: "曲.txt" });
  });
});

describe("GET /api/import/search", () => {
  it("요약과 가사 유무, 가져옴 표시", async () => {
    let res = await app.request(`/api/import/search?q=${encodeURIComponent("千本桜")}`);
    expect(res.status).toBe(200);
    let body = (await res.json()) as { items: { id: number; hasJapaneseLyrics: boolean; imported: string | null; lyrics?: unknown }[] };
    expect(body.items.map((s) => [s.id, s.hasJapaneseLyrics, s.imported])).toEqual([
      [8394, true, null],
      [15763, false, null],
      [99, false, null],
    ]);
    expect(body.items[0]!.lyrics).toBeUndefined();

    const pv = (await (await app.request("/api/import/preview?song=8394")).json()) as Preview;
    expect((await post("/api/import/save", { text: pv.text, title: pv.title, producer: pv.producer, source: pv.source })).status).toBe(201);
    res = await app.request(`/api/import/search?q=x`);
    body = (await res.json()) as typeof body;
    // 커버도 원곡을 가져왔으면 가져옴
    expect(body.items.map((s) => s.imported)).toEqual(["vocaloid/黒うさP/千本桜.txt", "vocaloid/黒うさP/千本桜.txt", null]);
  });

  it("빈 검색어", async () => {
    const res = await app.request("/api/import/search?q=");
    expect(await res.json()).toEqual({ items: [], totalCount: 0 });
  });
});

describe("P 검색", () => {
  it("GET /api/import/artists: P 목록", async () => {
    const res = await app.request("/api/import/artists?q=kurousa");
    expect(res.status).toBe(200);
    const j = (await res.json()) as { items: { id: number; name: string; url: string }[] };
    expect(j.items).toEqual([expect.objectContaining({ id: 310, name: "黒うさP", url: "https://vocadb.net/Ar/310" })]);
  });

  it("GET /api/import/search?artist=: 그 P의 곡, 기본 인기순, sort=new면 최신순", async () => {
    calls.length = 0;
    let res = await app.request("/api/import/search?artist=310");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { items: unknown[] }).items).toHaveLength(3);
    let u = new URL(calls.at(-1)!);
    expect(u.searchParams.getAll("artistId[]")).toEqual(["310"]);
    expect(u.searchParams.get("sort")).toBe("RatingScore");
    // 기본 종류: 원곡 + 리마스터(공주열차 空奏列車 같은 P 본인의 리마스터)
    expect(u.searchParams.get("songTypes")).toBe("Original,Remaster");
    res = await app.request("/api/import/search?artist=310&sort=new");
    u = new URL(calls.at(-1)!);
    expect(u.searchParams.get("sort")).toBe("PublishDate");
    expect((await app.request("/api/import/search?artist=abc")).status).toBe(400);
  });
});

describe("GET /api/import/preview", () => {
  it("원문·변환 결과·변환 지점", async () => {
    const res = await app.request("/api/import/preview?song=8394");
    expect(res.status).toBe(200);
    const pv = (await res.json()) as Preview;
    expect(pv.raw).toBe("大胆不敵 \n磊々落々（らいらいらくらく）反戦国家\n\n\n青藍(せいらん)の空");
    expect(pv.points.map((p) => p.line)).toEqual([1, 4]);
    expect(pv.text).toBe("# 千本桜 / 黒うさP\n大胆不敵\n磊々落々＜らいらいらくらく＞反戦国家\n\n青藍＜せいらん＞の空\n");
    expect(pv.id).toBe("vocaloid/黒うさP/千本桜.txt");
    expect(pv.singers).toEqual(["初音ミク"]);
    expect(pv.exists).toBe(false);
    expect(pv.source).toMatchObject({ kind: "vocadb", songId: 8394, lyricsId: 3637, lyricsSource: "KKBOX" });
  });

  it("커버는 원곡 가사, 원곡 id를 남긴다", async () => {
    const pv = (await (await app.request("/api/import/preview?song=15763")).json()) as Preview;
    expect(pv.lyricsSong.id).toBe(8394);
    expect(pv.source).toMatchObject({ songId: 15763, originalSongId: 8394 });
  });

  it("가사가 없으면 404, 잘못된 id는 400, 없는 곡은 404", async () => {
    expect((await app.request("/api/import/preview?song=99")).status).toBe(404);
    expect((await app.request("/api/import/preview?song=abc")).status).toBe(400);
    expect((await app.request("/api/import/preview?song=5")).status).toBe(404);
  });

  it("POST: 붙여넣기·끈 줄", async () => {
    const res = await post("/api/import/preview", { raw: "愛（あい）\n恋（こい）×2", rubyOffLines: [1], expandRepeats: true, title: "曲" });
    const body = (await res.json()) as { text: string; folder: string };
    expect(body.text).toBe("# 曲\n愛＜あい＞\n恋（こい）\n恋（こい）\n");
    expect(body.folder).toBe("vocaloid");
    expect((await post("/api/import/preview", { raw: 1 })).status).toBe(400);
    expect((await post("/api/import/preview", { raw: "", rubyOffLines: ["a"] })).status).toBe(400);
  });
});

describe("POST /api/import/save", () => {
  it("기본 위치에 저장하고 메타데이터를 남긴다, 두 번째는 409", async () => {
    const pv = (await (await app.request("/api/import/preview?song=15763")).json()) as Preview;
    const req = { text: pv.text, title: pv.title, producer: pv.producer, singers: pv.singers, tags: ["ボカロ", " ", "ボカロ"], source: pv.source };
    const res = await post("/api/import/save", req);
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string; sha1: string; meta: TextMeta };
    expect(body.id).toBe("vocaloid/黒うさP/千本桜.txt");
    expect(await readFile(join(textsDir, "vocaloid", "黒うさP", "千本桜.txt"), "utf8")).toBe(pv.text);
    expect(body.meta).toMatchObject({
      sha1: body.sha1,
      textId: body.id,
      source: "vocadb",
      vocadbSongId: 15763,
      vocadbOriginalId: 8394,
      vocadbLyricsId: 3637,
      producer: "黒うさP",
      importedAt: "2026-12-08T00:00:00.000Z",
      tags: ["ボカロ"],
    });
    expect(await readMeta(dataDir, body.sha1)).toEqual(body.meta);

    const again = await post("/api/import/save", req);
    expect(again.status).toBe(409);

    const meta = await app.request(`/api/import/meta?id=${encodeURIComponent(body.id)}`);
    expect(((await meta.json()) as { meta: TextMeta }).meta.vocadbSongId).toBe(15763);
  });

  it("폴더·이름 지정, 못 쓰는 글자 치환", async () => {
    const res = await post("/api/import/save", { text: "本文", folder: "my/P:Q", name: "A/B?", source: { kind: "paste" } });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string };
    expect(body.id).toBe("my/P：Q/A／B？.txt");
    expect(await readFile(join(textsDir, "my", "P：Q", "A／B？.txt"), "utf8")).toBe("本文\n");
  });

  it("곡명에 / 가 있어도 기본 위치가 한 칸", async () => {
    const pv = (await (await app.request("/api/import/preview?song=777")).json()) as Preview;
    expect(pv.id).toBe("vocaloid/P／Q/A／B： C？.txt");
  });

  it("잘못된 요청은 400, 파일을 남기지 않는다", async () => {
    expect((await post("/api/import/save", { text: "", title: "x", source: { kind: "paste" } })).status).toBe(400);
    expect((await post("/api/import/save", { text: "a", title: "x", source: { kind: "web" } })).status).toBe(400);
    expect((await post("/api/import/save", { text: "a", source: { kind: "paste" } })).status).toBe(400);
    expect((await post("/api/import/save", { text: "a", title: "x", folder: "../out", source: { kind: "paste" } })).status).toBe(400);
    expect((await post("/api/import/save", { text: "a", title: "x", source: { kind: "vocadb", songId: -1 } })).status).toBe(400);
    expect(await listMeta(dataDir)).toEqual([]);
  });

  it("밖을 가리키는 폴더 링크는 거부", async () => {
    const outside = join(tmp, "outside");
    await mkdir(outside);
    await mkdir(textsDir, { recursive: true });
    await symlink(outside, join(textsDir, "link"));
    const res = await post("/api/import/save", { text: "a", title: "x", folder: "link", source: { kind: "paste" } });
    expect(res.status).toBe(400);
  });
});

describe("meta.ts", () => {
  const sha1 = "a".repeat(40);
  it("쓰기·읽기·갱신·목록", async () => {
    expect(await readMeta(dataDir, sha1)).toBeNull();
    await writeMeta(dataDir, { version: 1, sha1, source: "paste", importedAt: "2026-12-08T00:00:00Z", tags: [] });
    const m = await updateMeta(dataDir, sha1, { tags: ["x"], title: "t" });
    expect(m).toMatchObject({ sha1, tags: ["x"], title: "t", source: "paste" });
    expect((await listMeta(dataDir)).map((x) => x.sha1)).toEqual([sha1]);
  });
  it("잘못된 sha1·손상된 파일", async () => {
    await expect(readMeta(dataDir, "../x")).rejects.toThrow();
    await mkdir(join(dataDir, "meta"), { recursive: true });
    await writeFile(join(dataDir, "meta", `${"b".repeat(40)}.json`), "{broken");
    expect(await readMeta(dataDir, "b".repeat(40))).toBeNull();
    expect(await listMeta(dataDir)).toEqual([]);
  });
});
