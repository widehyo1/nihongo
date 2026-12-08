import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
    expect(body.textsDir).toBe("/tmp/texts");
    expect(body.linesPerPage).toBe(5);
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
    expect(now).toMatchObject({ linesPerPage: 3, textsDir: "/tmp/other" });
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
