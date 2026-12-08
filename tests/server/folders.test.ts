import { mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.ts";
import { DEFAULT_CONFIG } from "../../src/server/config.ts";
import { onTextIdsMoved } from "../../src/server/folders.ts";
import type { FolderNode } from "../../src/server/library.ts";
import { type ResultRecord, appendResult, readSummaries, relinkMovedTexts, rewriteTextIds } from "../../src/server/store.ts";

let base = "";
let texts = "";
let data = "";
let app: ReturnType<typeof createApp>;

async function put(rel: string, body: string) {
  const p = join(texts, ...rel.split("/"));
  await mkdir(join(p, ".."), { recursive: true });
  await writeFile(p, body);
}

function rec(text: string, sha1: string, kpm = 100): ResultRecord {
  return {
    ts: new Date().toISOString(), text, text_sha1: sha1, mode: "free", input: "romaji",
    from_line: 0, next_line: 1, next_seg: 0, completed: false, elapsed_ms: 1000, kpm, cpm: 50, accuracy: 0.9, lines_done: 1, typos: {},
  };
}

const post = (path: string, body: unknown) =>
  app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

async function textList() {
  return (await (await app.request("/api/texts")).json()) as { id: string; sha1: string; plays?: number }[];
}
async function sha1Of(id: string) {
  return (await textList()).find((t) => t.id === id)!.sha1;
}

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), "nihongo-folders-"));
  texts = join(base, "texts");
  data = join(base, "data");
  await mkdir(texts);
  await writeFile(join(base, "secret.txt"), "밖");
  await put("a.txt", "あ");
  await put("a.reading.txt", "あ");
  await put("song/p1/b.txt", "び");
  await put("song/p1/c.txt", "し");
  await put("song/d.txt", "で");
  await mkdir(join(texts, "empty"));
  await symlink(join(base, "secret.txt"), join(texts, "out.txt"));
  app = createApp({ ...DEFAULT_CONFIG, textsDir: texts, dataDir: data });
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe("GET /api/folders", () => {
  it("빈 폴더까지 넣은 트리와 글 수(바로·합계). 읽기 파일과 밖 링크는 세지 않는다", async () => {
    const res = await app.request("/api/folders");
    expect(res.status).toBe(200);
    const { tree, relinked } = (await res.json()) as { tree: FolderNode; relinked: unknown[] };
    expect(relinked).toEqual([]);
    expect(tree).toMatchObject({ path: "", count: 1, total: 4 });
    expect(tree.children.map((c) => c.path)).toEqual(["empty", "song"]);
    const song = tree.children[1]!;
    expect(song).toMatchObject({ name: "song", count: 1, total: 3 });
    expect(song.children).toEqual([{ path: "song/p1", name: "p1", count: 2, total: 2, children: [] }]);
  });

  it("textsDir가 없으면 빈 트리", async () => {
    const a = createApp({ ...DEFAULT_CONFIG, textsDir: join(base, "없음"), dataDir: data });
    const { tree } = (await (await a.request("/api/folders")).json()) as { tree: FolderNode };
    expect(tree).toEqual({ path: "", name: "", count: 0, total: 0, children: [] });
  });
});

describe("POST /api/folders", () => {
  it("새 폴더를 만들고, 이미 있으면 409", async () => {
    expect((await post("/api/folders", { path: "song/new" })).status).toBe(201);
    expect((await readdir(join(texts, "song"))).sort()).toContain("new");
    expect((await post("/api/folders", { path: "song/new" })).status).toBe(409);
  });

  it("밖·숨김·부모 없음·잘못된 요청은 400", async () => {
    for (const path of ["../x", "/abs", ".hidden", "no/parent", "a:b", "", "x/../y"]) {
      expect((await post("/api/folders", { path })).status, path).toBe(400);
    }
    expect((await post("/api/folders", { nope: 1 })).status).toBe(400);
    const res = await app.request("/api/folders", { method: "POST", body: "{" });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/folders/move (앱 안 이동, T2)", () => {
  it("글을 옮기면 읽기 파일도 따라가고 기록 id가 바뀐다", async () => {
    const sha = await sha1Of("a.txt");
    await appendResult(data, rec("a.txt", sha));
    await appendResult(data, rec("song/d.txt", "x"));
    const res = await post("/api/folders/move", { kind: "text", from: "a.txt", to: "song/p1/a2.txt" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ kind: "text", from: "a.txt", to: "song/p1/a2.txt", records: 1 });
    expect((await readdir(join(texts, "song/p1"))).sort()).toEqual(["a2.reading.txt", "a2.txt", "b.txt", "c.txt"]);
    const list = await textList();
    expect(list.find((t) => t.id === "song/p1/a2.txt")?.plays).toBe(1);
    expect(list.find((t) => t.id === "a.txt")).toBeUndefined();
    const sums = await readSummaries(data);
    expect([...sums.keys()].sort()).toEqual(["song/d.txt", "song/p1/a2.txt"]);
  });

  it("폴더 이름을 바꾸면 그 아래 모든 글의 기록이 바뀐다", async () => {
    await appendResult(data, rec("song/p1/b.txt", "1"));
    await appendResult(data, rec("song/d.txt", "2"));
    await appendResult(data, rec("songs/x.txt", "3")); // 접두어만 같은 다른 폴더는 그대로
    const res = await post("/api/folders/move", { kind: "folder", from: "song", to: "empty/vocaloid" });
    expect(await res.json()).toMatchObject({ records: 2 });
    const sums = await readSummaries(data);
    expect([...sums.keys()].sort()).toEqual(["empty/vocaloid/d.txt", "empty/vocaloid/p1/b.txt", "songs/x.txt"]);
  });

  it("대소문자만 바꾸는 이름 바꾸기", async () => {
    const res = await post("/api/folders/move", { kind: "folder", from: "empty", to: "Empty" });
    expect(res.status).toBe(200);
    expect(await readdir(texts)).toContain("Empty");
  });

  it("자기 안으로·이미 있음·밖·txt 아님·링크는 거부", async () => {
    expect((await post("/api/folders/move", { kind: "folder", from: "song", to: "song/p1/song" })).status).toBe(400);
    expect((await post("/api/folders/move", { kind: "folder", from: "song", to: "song" })).status).toBe(400);
    expect((await post("/api/folders/move", { kind: "text", from: "a.txt", to: "song/d.txt" })).status).toBe(409);
    await put("song/a.reading.txt", "x");
    expect((await post("/api/folders/move", { kind: "text", from: "a.txt", to: "song/a.txt" })).status).toBe(409);
    expect(await readdir(texts)).toContain("a.txt"); // 충돌이면 아무것도 옮기지 않는다
    expect((await post("/api/folders/move", { kind: "text", from: "a.txt", to: "../a.txt" })).status).toBe(400);
    expect((await post("/api/folders/move", { kind: "text", from: "a.txt", to: "a.md" })).status).toBe(400);
    expect((await post("/api/folders/move", { kind: "text", from: "out.txt", to: "o.txt" })).status).toBe(400);
    expect((await post("/api/folders/move", { kind: "text", from: "없음.txt", to: "o.txt" })).status).toBe(404);
    expect((await post("/api/folders/move", { kind: "folder", from: "", to: "x" })).status).toBe(400);
    expect((await post("/api/folders/move", { kind: "x", from: "a.txt", to: "b.txt" })).status).toBe(400);
  });

  it("다른 모듈의 훅도 같은 대응을 받는다", async () => {
    const seen: (string | undefined)[] = [];
    onTextIdsMoved(async (_d, map) => {
      seen.push(map("song/p1/b.txt"), map("a.txt"));
    });
    await post("/api/folders/move", { kind: "folder", from: "song/p1", to: "p1" });
    expect(seen.slice(-2)).toEqual(["p1/b.txt", undefined]);
  });
});

describe("POST /api/folders/trash", () => {
  it("글은 읽기 파일과 함께 dataDir/trash/<칸>/원래 경로로 옮긴다", async () => {
    const res = await post("/api/folders/trash", { kind: "text", path: "a.txt" });
    expect(res.status).toBe(200);
    const { trashed } = (await res.json()) as { trashed: string };
    expect(trashed).toMatch(/^trash\/[^/]+\/a\.txt$/);
    const slot = join(data, ...trashed.split("/").slice(0, 2));
    expect((await readdir(slot)).sort()).toEqual([".trash.json", "a.reading.txt", "a.txt"]);
    expect(JSON.parse(await readFile(join(slot, ".trash.json"), "utf8"))).toMatchObject({ kind: "text", path: "a.txt" });
    expect(await readdir(texts)).not.toContain("a.txt");
  });

  it("폴더도 통째로 옮긴다. 맨 위·밖·없는 것은 거부", async () => {
    const { trashed } = (await (await post("/api/folders/trash", { kind: "folder", path: "song/p1" })).json()) as {
      trashed: string;
    };
    expect((await readdir(join(data, ...trashed.split("/")))).sort()).toEqual(["b.txt", "c.txt"]);
    expect(await readdir(join(texts, "song"))).toEqual(["d.txt"]);
    expect((await post("/api/folders/trash", { kind: "folder", path: "" })).status).toBe(400);
    expect((await post("/api/folders/trash", { kind: "folder", path: ".." })).status).toBe(400);
    expect((await post("/api/folders/trash", { kind: "text", path: "out.txt" })).status).toBe(400);
    expect((await post("/api/folders/trash", { kind: "folder", path: "없음" })).status).toBe(404);
    expect(await readFile(join(base, "secret.txt"), "utf8")).toBe("밖");
  });
});

describe("Finder 이동 기록 잇기 (T2)", () => {
  it("기록 id의 글이 없고 같은 sha1의 글이 하나 있으면 잇는다", async () => {
    const sha = await sha1Of("song/d.txt");
    await appendResult(data, rec("song/d.txt", sha, 120));
    await rename(join(texts, "song/d.txt"), join(texts, "empty/d.txt"));
    const { relinked } = (await (await app.request("/api/folders")).json()) as { relinked: unknown };
    expect(relinked).toEqual([{ from: "song/d.txt", to: "empty/d.txt" }]);
    expect((await textList()).find((t) => t.id === "empty/d.txt")?.plays).toBe(1);
    // 다시 읽어도 더 할 일이 없다
    expect(await (await post("/api/folders/relink", {})).json()).toEqual({ relinked: [] });
  });

  it("같은 sha1의 글이 둘 이상이면(복사본) 잇지 않는다", async () => {
    const sha = await sha1Of("song/d.txt");
    await appendResult(data, rec("song/d.txt", sha));
    await rename(join(texts, "song/d.txt"), join(texts, "empty/d.txt"));
    await put("empty/d2.txt", "で");
    const { relinked } = (await (await app.request("/api/folders")).json()) as { relinked: unknown };
    expect(relinked).toEqual([]);
  });

  it("마지막 기록의 sha1이 안 맞으면 예전 기록의 sha1로도 찾는다", async () => {
    const sha = await sha1Of("a.txt");
    await appendResult(data, rec("old/a.txt", sha));
    await appendResult(data, rec("old/a.txt", "고치기 전"));
    expect(await relinkMovedTexts(data, [{ id: "a.txt", sha1: sha }])).toEqual([{ from: "old/a.txt", to: "a.txt" }]);
  });
});

describe("store: 기록 id 다시 쓰기", () => {
  it("손상된 줄은 그대로 두고, 바꾼 줄 수를 돌려준다", async () => {
    await appendResult(data, rec("a.txt", "1"));
    await writeFile(join(data, "results.jsonl"), "깨진 줄\n", { flag: "a" });
    await appendResult(data, rec("b.txt", "2"));
    expect(await rewriteTextIds(data, (id) => (id === "a.txt" ? "z.txt" : undefined))).toBe(1);
    const lines = (await readFile(join(data, "results.jsonl"), "utf8")).split("\n");
    expect(lines[1]).toBe("깨진 줄");
    expect(JSON.parse(lines[0]!).text).toBe("z.txt");
    expect(lines[3]).toBe("");
  });

  it("다시 쓰는 중에 덧붙인 기록도 잃지 않는다", async () => {
    await appendResult(data, rec("a.txt", "1"));
    const jobs: Promise<unknown>[] = [];
    for (let i = 0; i < 20; i++) {
      jobs.push(appendResult(data, rec(`n${i}.txt`, "x")));
      jobs.push(rewriteTextIds(data, (id) => (id === "a.txt" ? "b.txt" : id === "b.txt" ? "a.txt" : undefined)));
    }
    await Promise.all(jobs);
    const sums = await readSummaries(data);
    expect(sums.size).toBe(21);
  });

  it("기록 파일이 없으면 0", async () => {
    expect(await rewriteTextIds(data, () => "x")).toBe(0);
    expect(await relinkMovedTexts(data, [])).toEqual([]);
  });
});
