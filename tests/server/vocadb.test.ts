import { describe, expect, it } from "vitest";
import {
  type FetchLike,
  VocaDbError,
  type VocaLyrics,
  createVocaDbClient,
  parseSong,
  pickJapaneseOriginal,
} from "../../src/server/vocadb.ts";

const lyr = (id: number, translationType: string, cultureCodes: string[], value = "歌詞です"): VocaLyrics => ({
  id, value, source: "src", url: "https://example.com", translationType, cultureCodes,
});

/** 실제 응답(2026-12-08 확인)과 같은 모양의 곡 */
const ORIGINAL = {
  id: 8394,
  name: "千本桜",
  defaultName: "千本桜",
  songType: "Original",
  artistString: "黒うさP feat. 初音ミク",
  publishDate: "2011-09-17T00:00:00Z",
  artists: [
    { name: "黒うさP", categories: "Producer", isSupport: false, artist: { id: 310, name: "黒うさP" } },
    { name: "初音ミク", categories: "Vocalist", isSupport: false, artist: { id: 1, name: "初音ミク" } },
    { name: "三重の人", categories: "Animator", isSupport: false },
  ],
  lyrics: [lyr(3637, "Original", ["ja"], "大胆不敵にハイカラ革命"), lyr(3638, "Romanized", ["ha"]), lyr(3639, "Translation", ["en"])],
};
const COVER = {
  id: 15763, name: "千本桜", songType: "Cover", artistString: "黒うさP feat. ぐるたみん", originalVersionId: 8394, lyrics: [],
};

/** 경로 → 응답. 부른 URL을 남긴다. */
function fakeFetch(routes: Record<string, unknown>, calls: string[] = []): FetchLike {
  return async (url, init) => {
    calls.push(url);
    expect(init?.headers?.["User-Agent"]).toBeTruthy();
    const u = new URL(url);
    const body = routes[u.pathname];
    if (body === undefined) return new Response("not found", { status: 404 });
    if (body instanceof Response) return body;
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  };
}

describe("pickJapaneseOriginal", () => {
  it("Original + ja", () => {
    expect(pickJapaneseOriginal(ORIGINAL.lyrics)?.id).toBe(3637);
  });
  it("ja-JP도 받고, 여럿이면 긴 것", () => {
    expect(pickJapaneseOriginal([lyr(1, "Original", ["ja-JP"], "短い"), lyr(2, "Original", ["ja"], "もっと長い歌詞")])?.id).toBe(2);
  });
  it("번역·로마자·빈 가사는 고르지 않는다", () => {
    expect(pickJapaneseOriginal([lyr(1, "Translation", ["ja"]), lyr(2, "Original", ["ja"], "  ")])).toBeNull();
  });
  it("언어 코드가 비면 가나가 든 Original", () => {
    expect(pickJapaneseOriginal([lyr(1, "Original", [""], "かなの歌詞")])?.id).toBe(1);
    expect(pickJapaneseOriginal([lyr(1, "Original", [], "English only")])).toBeNull();
  });
});

describe("parseSong", () => {
  it("P명·가수는 artists의 역할로", () => {
    const s = parseSong(ORIGINAL)!;
    expect(s.producers).toEqual(["黒うさP"]);
    expect(s.singers).toEqual(["初音ミク"]);
    expect(s.lyrics).toHaveLength(3);
  });
  it("artists가 없으면 artistString의 feat.", () => {
    const s = parseSong(COVER)!;
    expect(s.producers).toEqual(["黒うさP"]);
    expect(s.singers).toEqual(["ぐるたみん"]);
    expect(s.originalVersionId).toBe(8394);
  });
  it("id가 없으면 null", () => {
    expect(parseSong({ name: "x" })).toBeNull();
  });
});

describe("createVocaDbClient", () => {
  it("검색: songTypes=Original, fields=Lyrics", async () => {
    const calls: string[] = [];
    const client = createVocaDbClient({
      fetch: fakeFetch({ "/api/songs": { items: [ORIGINAL, { bad: 1 }], term: "千本桜", totalCount: 2 } }, calls),
      baseUrl: "https://vocadb.test",
    });
    const r = await client.searchSongs(" 千本桜 ");
    expect(r.items.map((s) => s.id)).toEqual([8394]);
    expect(r.totalCount).toBe(2);
    const u = new URL(calls[0]!);
    expect(u.origin).toBe("https://vocadb.test");
    expect(u.searchParams.get("query")).toBe("千本桜");
    expect(u.searchParams.get("songTypes")).toBe("Original");
    expect(u.searchParams.get("fields")).toContain("Lyrics");
  });

  it("빈 검색어는 부르지 않는다, songTypes '' 는 빼고 보낸다", async () => {
    const calls: string[] = [];
    const client = createVocaDbClient({ fetch: fakeFetch({ "/api/songs": { items: [] } }, calls) });
    expect((await client.searchSongs("  ")).items).toEqual([]);
    expect(calls).toHaveLength(0);
    await client.searchSongs("x", { songTypes: "" });
    expect(new URL(calls[0]!).searchParams.has("songTypes")).toBe(false);
  });

  it("커버는 원곡을 따라가 가사를 찾는다", async () => {
    const calls: string[] = [];
    const client = createVocaDbClient({ fetch: fakeFetch({ "/api/songs/15763": COVER, "/api/songs/8394": ORIGINAL }, calls) });
    const r = await client.findJapaneseLyrics(15763);
    expect(r.song.id).toBe(15763);
    expect(r.lyricsSong?.id).toBe(8394);
    expect(r.lyrics?.id).toBe(3637);
    expect(calls.map((c) => new URL(c).pathname)).toEqual(["/api/songs/15763", "/api/songs/8394"]);
  });

  it("원곡에도 없거나 순환하면 null", async () => {
    const a = { id: 1, name: "a", originalVersionId: 2, lyrics: [] };
    const b = { id: 2, name: "b", originalVersionId: 1, lyrics: [] };
    const client = createVocaDbClient({ fetch: fakeFetch({ "/api/songs/1": a, "/api/songs/2": b }) });
    const r = await client.findJapaneseLyrics(1);
    expect(r.lyrics).toBeNull();
    expect(r.lyricsSong).toBeNull();
  });

  it("오류는 VocaDbError(상태 코드 포함)", async () => {
    const client = createVocaDbClient({
      fetch: fakeFetch({ "/api/songs/5": new Response("x", { status: 503 }), "/api/songs/6": new Response("<html>", { status: 200 }) }),
    });
    await expect(client.getSong(404)).rejects.toMatchObject({ status: 404 });
    await expect(client.getSong(5)).rejects.toMatchObject({ status: 503 });
    await expect(client.getSong(6)).rejects.toBeInstanceOf(VocaDbError);
    const down = createVocaDbClient({ fetch: async () => { throw new Error("offline"); } });
    await expect(down.getSong(1)).rejects.toBeInstanceOf(VocaDbError);
  });
});

describe("P(아티스트) 검색", () => {
  it("아티스트를 팔로워 순으로 찾고, P·서클 종류만 묻는다", async () => {
    const calls: string[] = [];
    const client = createVocaDbClient({
      fetch: fakeFetch({ "/api/artists": { items: [{ id: 2734, name: "Orangestar", artistType: "Producer", additionalNames: "蜜柑星P" }] } }, calls),
    });
    const r = await client.searchArtists("orangestar");
    expect(r).toEqual([{ id: 2734, name: "Orangestar", artistType: "Producer", additionalNames: "蜜柑星P", url: "https://vocadb.net/Ar/2734" }]);
    const u = new URL(calls[0]!);
    expect(u.searchParams.get("query")).toBe("orangestar");
    expect(u.searchParams.get("sort")).toBe("FollowerCount");
    expect(u.searchParams.get("artistTypes")).toContain("Producer");
  });

  it("없으면 글자·숫자 경계를 띄워 단어로 다시 찾는다 (deco27 → DECO*27)", async () => {
    const calls: string[] = [];
    const fetch: FetchLike = async (url) => {
      calls.push(url);
      const u = new URL(url);
      const items = u.searchParams.get("nameMatchMode") === "Words" ? [{ id: 45, name: "DECO*27", artistType: "Producer" }] : [];
      return new Response(JSON.stringify({ items }), { status: 200 });
    };
    const r = await createVocaDbClient({ fetch }).searchArtists("deco27");
    expect(r.map((a) => a.name)).toEqual(["DECO*27"]);
    expect(new URL(calls[1]!).searchParams.get("query")).toBe("deco 27");
  });

  it("아티스트의 곡: artistId[]로 찾고 정렬을 고른다", async () => {
    const calls: string[] = [];
    const client = createVocaDbClient({ fetch: fakeFetch({ "/api/songs": { items: [ORIGINAL], totalCount: 1 } }, calls) });
    const r = await client.searchSongs("", { artistId: 310, sort: "PublishDate" });
    expect(r.items[0]!.id).toBe(8394);
    const u = new URL(calls[0]!);
    expect(u.searchParams.getAll("artistId[]")).toEqual(["310"]);
    expect(u.searchParams.get("sort")).toBe("PublishDate");
    expect(u.searchParams.get("query")).toBeNull();
  });
});
