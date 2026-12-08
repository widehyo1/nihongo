import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.ts";
import { DEFAULT_CONFIG } from "../../src/server/config.ts";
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
    expect(second[0]).toEqual({ surface: "明日", reading: "あした", ruby: true });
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
