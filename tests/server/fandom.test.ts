import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createImporter } from "../../src/server/ext/importer.ts";
import {
  cleanWikiText,
  createFandomClient,
  extractJapaneseLyrics,
  parseSongPage,
  titleFromInput,
  titleFromPageTitle,
} from "../../src/server/fandom.ts";
import type { FetchLike } from "../../src/server/vocadb.ts";

// Vocaloid Lyrics Wiki 페이지 모양(2026-12-08 rest.php로 받은 것을 줄임)
const MELT = `{{sort}}{{Infobox_Song
|image = Melt.jpg
|songtitle = "'''メルト'''"<br />Romaji: Meruto<br />English: Melt
|singer = {{Singer|Hatsune Miku (VOCALOID)}}
|producer = [[ryo (supercell)|ryo]] (music, lyrics)<br />huke (illustration)
|link = [https://www.nicovideo.jp/watch/sm1715919 Niconico Broadcast]
|description = A song.}}

==Alternative Version==
{{AlternateVersion
|title =Miku Symphony
|singer =Hatsune Miku}}

==Lyrics==
{| style="width:100%"
|'''''Japanese'''''
|'''''Romaji'''''
|{{OfficialEnglish}}
|-
|朝　目が覚めて
|asa me ga samete
|When I woke up this morning
|-
|<br />
|
|-
|{{ruby|磊々落々|らいらいらくらく}}反戦国家<ref>注釈 | 이 안의 | 는 무시</ref>
|rairairakuraku hansen kokka
|Forbearing
|-
|[[メルト|メルト]]　溶けて&nbsp;しまいそう
|meruto
|Melt!
|-
|colspan="3"|<br />
|-
|style="color:red"|恋に落ちる''音''がした || koi ni || fell
|}
{{Translator|x|y}}

==Notable Derivatives==
{|
|other table
|}
`;

const ENGLISH = `{{Infobox Song
|songtitle = "'''Melt'''"
|singer = [[AVANNA]]
|producer = [[A Brass Leaf]] (music, lyrics)}}

==Lyrics==
{{Lyrics|Release

Sweet release}}
`;

const TEMPLATE_JA = `==Lyrics==
{{Lyrics|あいうえお
{{ruby|空|そら}}を見る}}
`;

describe("위키 원문 정리", () => {
  it("링크·굵게·ref·틀을 걷고 ruby는 괄호 읽기로", () => {
    expect(cleanWikiText("[[a|비]][[c]] '''굵게''' x<ref>주</ref>{{Clr}}")).toBe("비c 굵게 x");
    expect(cleanWikiText("{{ruby|空|そら}}と{{ruby|ネコ|ねこ}}")).toBe("空（そら）と｜ネコ＜ねこ＞");
    expect(cleanWikiText("<ruby>漢字<rp>(</rp><rt>かんじ</rt><rp>)</rp></ruby>")).toBe("漢字（かんじ）");
    expect(cleanWikiText("a<br />b &amp; &#12354;")).toBe("a\nb & あ");
  });

  it("제목 입력과 페이지 제목", () => {
    expect(titleFromInput("https://vocaloidlyrics.fandom.com/wiki/%E3%83%A1%E3%83%AB%E3%83%88_(Melt)")).toBe("メルト (Melt)");
    expect(titleFromInput("千本桜_(Senbonzakura)")).toBe("千本桜 (Senbonzakura)");
    expect(titleFromPageTitle("メルト (Melt)")).toBe("メルト");
    expect(titleFromPageTitle("(Melt)")).toBe("(Melt)");
  });
});

describe("가사 표에서 일본어 열 뽑기", () => {
  it("Japanese 열만, 빈 줄은 하나로, ruby는 괄호 읽기로", () => {
    expect(extractJapaneseLyrics(MELT)).toBe(
      ["朝　目が覚めて", "", "磊々落々（らいらいらくらく）反戦国家", "メルト　溶けて しまいそう", "", "恋に落ちる音がした"].join("\n"),
    );
  });

  it("Japanese가 둘째 열이어도 그 열", () => {
    const w = `==Lyrics==\n{|\n!Romaji!!Japanese\n|-\n|sora||空を見る\n|}\n`;
    expect(extractJapaneseLyrics(w)).toBe("空を見る");
  });

  it("일본어가 없으면 null, {{Lyrics|…}} 틀은 가나가 있을 때만", () => {
    expect(extractJapaneseLyrics(ENGLISH)).toBeNull();
    expect(extractJapaneseLyrics(TEMPLATE_JA)).toBe("あいうえお\n空（そら）を見る");
  });

  it("정보 상자에서 곡명·P명·가수", () => {
    const s = parseSongPage(MELT, "メルト (Melt)");
    expect(s.title).toBe("メルト");
    expect(s.producer).toBe("ryo");
    expect(s.singers).toEqual(["Hatsune Miku"]);
    const e = parseSongPage(ENGLISH, "Melt");
    expect(e).toMatchObject({ title: "Melt", producer: "A Brass Leaf", singers: ["AVANNA"], lyrics: null });
    expect(parseSongPage("==Lyrics==\n{|\n|Japanese\n|-\n|空\n|}", "空 (Sora)").title).toBe("空");
  });
});

/** 가짜 rest.php */
const calls: string[] = [];
const fake: FetchLike = async (url) => {
  calls.push(url);
  const u = new URL(url);
  const path = decodeURIComponent(u.pathname);
  const page = (key: string, source: string) =>
    new Response(JSON.stringify({ id: 1, key, title: key.replace(/_/g, " "), license: { url: "https://www.fandom.com/licensing", title: "CC-BY-SA" }, source }));
  if (path === "/rest.php/v1/search/title") {
    return new Response(JSON.stringify({ pages: [{ id: 1, key: "メルト_(Melt)", title: "メルト (Melt)", excerpt: "Melt" }] }));
  }
  if (path === "/rest.php/v1/page/Melt_ryo") return page("Melt_ryo", "#REDIRECT [[メルト (Melt)]]");
  if (path === "/rest.php/v1/page/メルト_(Melt)") return page("メルト_(Melt)", MELT);
  if (path === "/rest.php/v1/page/Melt") return page("Melt", ENGLISH);
  if (path === "/rest.php/v1/page/Loop") return page("Loop", "#REDIRECT [[Loop]]");
  return new Response(JSON.stringify({ httpCode: 404 }), { status: 404 });
};

describe("Fandom 클라이언트", () => {
  it("제목 검색과 넘겨주기 따라가기", async () => {
    const c = createFandomClient({ fetch: fake });
    const items = await c.search("melt");
    expect(items).toEqual([{ key: "メルト_(Melt)", title: "メルト (Melt)", url: "https://vocaloidlyrics.fandom.com/wiki/%E3%83%A1%E3%83%AB%E3%83%88_(Melt)" }]);
    const p = await c.getPage("Melt ryo");
    expect(p.key).toBe("メルト_(Melt)");
    expect(p.license).toBe("CC-BY-SA");
    expect(await c.search("  ")).toEqual([]);
    await expect(c.getPage("Loop")).rejects.toThrow(/넘겨주기/);
    await expect(c.getPage("없는곡")).rejects.toMatchObject({ status: 404 });
  });
});

let tmp = "";
let textsDir = "";
let dataDir = "";
let app: Hono;

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "nihongo-fandom-"));
  textsDir = join(tmp, "texts");
  dataDir = join(tmp, "data");
  app = new Hono();
  createImporter({ fandom: createFandomClient({ fetch: fake }), now: () => new Date("2026-12-08T00:00:00Z") })(app, {
    paths: () => ({ textsDir, dataDir }),
    getProvider: async () => {
      throw new Error("쓰지 않음");
    },
  });
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

type FPreview = {
  raw: string;
  text: string;
  points: { line: number }[];
  title: string;
  producer: string;
  folder: string;
  name: string;
  id: string;
  exists: boolean;
  imported: string | null;
  source: Record<string, unknown>;
};

describe("가져오기 API: Fandom (T20)", () => {
  it("미리보기 → 저장 → 검색·미리보기에 가져옴 표시", async () => {
    const res = await app.request(`/api/import/fandom/preview?title=${encodeURIComponent("https://vocaloidlyrics.fandom.com/wiki/Melt_ryo")}`);
    expect(res.status).toBe(200);
    const p = (await res.json()) as FPreview;
    expect(p.title).toBe("メルト");
    expect(p.producer).toBe("ryo");
    expect(p.folder).toBe("vocaloid/ryo");
    expect(p.name).toBe("メルト.txt");
    expect(p.exists).toBe(false);
    expect(p.imported).toBeNull();
    expect(p.points).toEqual([expect.objectContaining({ line: 2, base: "磊々落々", reading: "らいらいらくらく" })]);
    expect(p.text.split("\n").slice(0, 3)).toEqual(["# メルト / ryo", "朝　目が覚めて", ""]);
    expect(p.text).toContain("磊々落々＜らいらいらくらく＞反戦国家");
    expect(p.source).toMatchObject({ kind: "fandom", license: "CC-BY-SA" });

    const save = await app.request("/api/import/save", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: p.text, folder: p.folder, name: p.name, title: p.title, producer: p.producer, source: p.source }),
    });
    expect(save.status).toBe(201);
    const saved = (await save.json()) as { id: string; meta: Record<string, unknown> };
    expect(saved.id).toBe("vocaloid/ryo/メルト.txt");
    expect(saved.meta).toMatchObject({ source: "fandom", license: "CC-BY-SA", url: p.source.url });
    expect(await readFile(join(textsDir, "vocaloid/ryo/メルト.txt"), "utf8")).toBe(p.text);

    const again = (await (await app.request("/api/import/fandom/preview?title=Melt_ryo")).json()) as FPreview;
    expect(again.imported).toBe("vocaloid/ryo/メルト.txt");
    expect(again.exists).toBe(true);
    const s = (await (await app.request("/api/import/fandom/search?q=melt")).json()) as { items: { imported: string | null }[] };
    expect(s.items[0]!.imported).toBe("vocaloid/ryo/メルト.txt");
  });

  it("일본어 가사가 없으면 404, 없는 페이지 404, 제목 없음 400, 빈 검색", async () => {
    const r = await app.request("/api/import/fandom/preview?title=Melt");
    expect(r.status).toBe(404);
    expect(await r.json()).toMatchObject({ error: "일본어 원문 가사가 없습니다", page: { key: "Melt" } });
    expect((await app.request("/api/import/fandom/preview?title=nope")).status).toBe(404);
    expect((await app.request("/api/import/fandom/preview")).status).toBe(400);
    expect(await (await app.request("/api/import/fandom/search?q=")).json()).toEqual({ items: [] });
  });
});
