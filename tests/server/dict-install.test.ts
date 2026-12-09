import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.ts";
import { DEFAULT_CONFIG } from "../../src/server/config.ts";
import { type FetchLike, closeDicts } from "../../src/server/dict/index.ts";
import { DICT_URLS, createInstaller } from "../../src/server/dict/install.ts";

const FIX = join(import.meta.dirname, "../fixtures/dict");
const JMDICT_ASSET = "https://example.invalid/jmdict-eng-common-3.6.1.json.zip";

/** kaikki·GitHub 대신 fixture 파일을 준다 */
const fakeFetch: FetchLike = async (url) => {
  if (url === DICT_URLS.jmdictRelease) {
    return Response.json({ assets: [{ name: "jmdict-eng-common-3.6.1.json.zip", browser_download_url: JMDICT_ASSET }] });
  }
  const file = url === DICT_URLS.ja ? "jawiki.jsonl" : url === DICT_URLS.ko ? "kowiki.jsonl" : url === JMDICT_ASSET ? "jmdict.json.zip" : null;
  if (!file) return new Response("not found", { status: 404 });
  const buf = await readFile(join(FIX, file));
  return new Response(buf, { headers: { "content-length": String(buf.length) } });
};

let dir = "";
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nihongo-dict-install-"));
  process.env.NIHONGO_DICT_TMP = join(dir, "dl");
});
afterAll(async () => {
  closeDicts();
  await rm(dir, { recursive: true, force: true });
});

describe("앱 안 사전 내려받기", () => {
  it("POST로 시작하고, 끝나면 사전이 열리고 받은 원본은 지운다", async () => {
    const dataDir = join(dir, "data");
    const app = createApp({ ...DEFAULT_CONFIG, textsDir: join(dir, "texts"), dataDir }, undefined, { dictFetch: fakeFetch });
    const json = async (res: Response) => (await res.json()) as Record<string, any>;

    expect((await json(await app.request("/api/dict/status"))).ready).toBe(false);
    expect((await json(await app.request("/api/dict/install"))).state).toBe("idle");

    const started = await app.request("/api/dict/install", { method: "POST" });
    expect(started.status).toBe(202);
    expect((await json(started)).state).toBe("running");

    let st: Record<string, any> = {};
    for (let i = 0; i < 200; i++) {
      st = await json(await app.request("/api/dict/install"));
      if (st.state !== "running") break;
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(st).toMatchObject({ state: "done" });

    const status = await json(await app.request("/api/dict/status"));
    expect(status.ready).toBe(true);
    expect(status.counts.jawiki).toBeGreaterThan(0);
    expect(status.counts.kowiki).toBeGreaterThan(0);
    expect(status.counts.jmdict).toBeGreaterThan(0);
    const word = await app.request(`/api/dict/word?word=${encodeURIComponent("激怒")}&texts=0`);
    expect(word.status).toBe(200);
  });

  it("받지 못하면 error 상태와 이유를 남기고, 다시 시작할 수 있다", async () => {
    const dl = join(dir, "dl-fail");
    let fail = true;
    const flaky: FetchLike = (url, init) => (fail ? Promise.resolve(new Response("x", { status: 503 })) : fakeFetch(url, init));
    const inst = createInstaller({ fetch: flaky, downloadDir: dl });
    await inst.start(join(dir, "data2"));
    expect(inst.status().state).toBe("error");
    expect(inst.status().error).toContain("503");
    expect(existsSync(join(dir, "data2", "dict", "dict.sqlite"))).toBe(false);

    fail = false;
    await inst.start(join(dir, "data2"));
    expect(inst.status().state).toBe("done");
    expect(existsSync(dl)).toBe(false);
  });
});
