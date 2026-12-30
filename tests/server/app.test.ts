import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.ts";
import { DEFAULT_CONFIG, loadConfig } from "../../src/server/config.ts";

let dir: string | null = null;
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = null;
});

describe("설정과 /api/config", () => {
  it("설정 파일이 없으면 기본값으로 만든다", async () => {
    dir = await mkdtemp(join(tmpdir(), "nihongo-"));
    const path = join(dir, "sub", "config.json");
    const c = await loadConfig(path);
    expect(c).toEqual(DEFAULT_CONFIG);
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual(DEFAULT_CONFIG);
  });

  it("/api/config는 화면용 설정과 펼친 textsDir를 돌려준다", async () => {
    const app = createApp({ ...DEFAULT_CONFIG, textsDir: "/tmp/texts" });
    const res = await app.request("/api/config");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.textsDir).toBe(resolve("/tmp/texts"));
    expect(body.linesPerPage).toBe(5);
    expect(body.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(body).not.toHaveProperty("port");
  });
});

describe("PUT /api/config", () => {
  it("검증한 설정을 파일에 저장하고 바로 반영한다", async () => {
    dir = await mkdtemp(join(tmpdir(), "nihongo-"));
    const path = join(dir, "config.json");
    const config = await loadConfig(path);
    const app = createApp(config, undefined, { configPath: path });
    const res = await app.request("/api/config", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ linesPerPage: 3, testSeconds: 60, autoAdvance: true, textsDir: "/tmp/other" }),
    });
    expect(res.status).toBe(200);
    const saved = JSON.parse(await readFile(path, "utf8"));
    expect(saved).toMatchObject({ linesPerPage: 3, testSeconds: 60, autoAdvance: true, textsDir: "/tmp/other" });
    const now = (await (await app.request("/api/config")).json()) as Record<string, unknown>;
    expect(now).toMatchObject({ linesPerPage: 3, textsDir: resolve("/tmp/other") });
  });

  it("범위를 벗어나거나 모르는 값은 400이고 파일은 그대로", async () => {
    dir = await mkdtemp(join(tmpdir(), "nihongo-"));
    const path = join(dir, "config.json");
    const app = createApp(await loadConfig(path), undefined, { configPath: path });
    for (const bad of [{ linesPerPage: 0 }, { inputMode: "x" }, { punctMap: { a: "ー" } }, { port: 1 }, { gaugeMaxKpm: "800" }]) {
      const res = await app.request("/api/config", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(bad) });
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual(DEFAULT_CONFIG);
  });
});

describe("POST /api/preview-readings", () => {
  it("본문 루비는 유지하고 나머지 한자에 자동 요미가나를 채워 돌려준다", async () => {
    dir = await mkdtemp(join(tmpdir(), "nihongo-"));
    const app = createApp(
      { ...DEFAULT_CONFIG, textsDir: join(dir, "texts"), dataDir: join(dir, "data") },
      async () => ({
        name: "fake",
        tokenize: (text) => {
          if (text === "きょうは天気") {
            return [
              { surface: "きょう", reading: "キョウ" },
              { surface: "は", reading: "ハ" },
              { surface: "天気", reading: "テンキ" },
            ];
          }
          return [{ surface: text }];
        },
      }),
    );
    const res = await app.request("/api/preview-readings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "# 題名\n\n今日＜きょう＞は天気\n" }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      lines: (
        | { kind: "blank" }
        | { kind: "title"; title: string }
        | { kind: "line"; segments: { surface: string; reading: string; ruby: boolean; auto?: boolean }[] }
      )[];
    };
    expect(body.lines).toHaveLength(3);
    expect(body.lines[0]).toEqual({ kind: "title", title: "題名" });
    expect(body.lines[1]).toEqual({ kind: "blank" });
    expect(body.lines[2]).toEqual({
      kind: "line",
      segments: [
        { surface: "今日", reading: "きょう", ruby: true },
        { surface: "は", reading: "は", ruby: false },
        { surface: "天気", reading: "てんき", ruby: true, auto: true },
      ],
    });
  });

  it("text가 문자열이 아니면 400", async () => {
    const app = createApp(DEFAULT_CONFIG);
    const res = await app.request("/api/preview-readings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: 123 }),
    });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/text-raw", () => {
  it("지정한 폴더에 새 글을 만들고 중복·잘못된 입력은 거부한다", async () => {
    dir = await mkdtemp(join(tmpdir(), "nihongo-"));
    const textsDir = join(dir, "texts");
    const app = createApp(
      { ...DEFAULT_CONFIG, textsDir, dataDir: join(dir, "data") },
      async () => ({ name: "fake", tokenize: (text) => [{ surface: text }] }),
    );
    const created = await app.request("/api/text-raw", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ folder: "뉴스/정치", title: "今日の記事", raw: "天気は晴れです。\n" }),
    });
    expect(created.status).toBe(201);
    const body = (await created.json()) as { id: string; title: string; raw: string };
    expect(body.id).toBe("뉴스/정치/今日の記事.txt");
    expect(body.title).toBe("今日の記事");
    expect(body.raw).toBe("# 今日の記事\n天気は晴れです。\n");
    expect(await readFile(join(textsDir, "뉴스", "정치", "今日の記事.txt"), "utf8")).toBe(body.raw);

    // 같은 이름으로 다시 만들면 409
    const dup = await app.request("/api/text-raw", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ folder: "뉴스/정치", title: "今日の記事", raw: "別の本文" }),
    });
    expect(dup.status).toBe(409);

    // 경로 탈출·빈 본문은 400
    const badPath = await app.request("/api/text-raw", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ folder: "../escape", title: "x", raw: "本文" }),
    });
    expect(badPath.status).toBe(400);

    const emptyBody = await app.request("/api/text-raw", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ folder: "", title: "빈글", raw: "   \n" }),
    });
    expect(emptyBody.status).toBe(400);
  });
});
