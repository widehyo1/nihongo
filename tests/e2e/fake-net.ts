/**
 * e2e용 가짜 외부 서비스. playwright.config.ts가 NIHONGO_FAKE_NET=1로 개발 서버를 띄우면 vite.config.ts가 이것을 createApp에 넣는다.
 * VocaDB는 곡 하나(가사 있음)와 P 하나(試験*27, id 777), Fandom은 늘 없음(404)을 돌려준다. 외부 네트워크에 나가지 않는다.
 */
import type { ImporterDeps } from "../../src/server/ext/importer.ts";
import { createFandomClient } from "../../src/server/fandom.ts";
import { type FetchLike, createVocaDbClient } from "../../src/server/vocadb.ts";

export const FAKE_SONG = {
  id: 424242,
  name: "試験の歌",
  songType: "Original",
  artistString: "試験P feat. 初音ミク",
  artists: [
    { name: "試験P", categories: "Producer", isSupport: false },
    { name: "初音ミク", categories: "Vocalist", isSupport: false },
  ],
  lyrics: [
    { id: 1, value: "今日（きょう）は良い天気\r\n\r\n\r\n明日も晴れ", source: "test", url: "https://example.test/lyrics", translationType: "Original", cultureCodes: ["ja"] },
  ],
};

const vocadb: FetchLike = async (url) => {
  const u = new URL(url);
  const routes: Record<string, unknown> = {
    "/api/songs": { items: [FAKE_SONG], totalCount: 1 },
    [`/api/songs/${FAKE_SONG.id}`]: FAKE_SONG,
    // P 검색: 'deco27'처럼 기호가 빠진 이름은 단어 맞춤(Words)으로만 찾힌다
    "/api/artists":
      u.searchParams.get("nameMatchMode") === "Words" || /試験/.test(u.searchParams.get("query") ?? "")
        ? { items: [{ id: 777, name: "試験*27", artistType: "Producer", additionalNames: "Shiken" }] }
        : { items: [] },
  };
  const body = routes[u.pathname];
  if (body === undefined) return new Response("", { status: 404 });
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
};

const nothing: FetchLike = async () => new Response(JSON.stringify({ pages: [] }), { status: 404 });

export function importerDeps(): ImporterDeps {
  return { client: createVocaDbClient({ fetch: vocadb }), fandom: createFandomClient({ fetch: nothing }) };
}
