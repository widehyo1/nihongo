import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type ResultRecord, appendResult, readSummaries, validateResult } from "../../src/server/store.ts";

let dir = "";
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nihongo-store-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const rec = (over: Partial<ResultRecord> = {}): ResultRecord => ({
  ts: "2026-12-08T10:00:00+09:00",
  text: "a.txt",
  text_sha1: "s1",
  mode: "free",
  input: "romaji",
  from_line: 0,
  next_line: 3,
  completed: false,
  elapsed_ms: 60000,
  kpm: 200,
  cpm: 100,
  accuracy: 95,
  lines_done: 3,
  typos: { 猫: 1 },
  ...over,
});

describe("기록 저장", () => {
  it("results.jsonl에 한 줄씩 덧붙인다", async () => {
    await appendResult(dir, rec());
    await appendResult(dir, rec({ kpm: 250 }));
    const lines = (await readFile(join(dir, "results.jsonl"), "utf8")).trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[1]!).kpm).toBe(250);
  });

  it("요약: 글별 최고 타/분, 연습 횟수, 이어 칠 위치(같은 sha1일 때만)", async () => {
    await appendResult(dir, rec({ kpm: 200, accuracy: 90 }));
    await appendResult(dir, rec({ kpm: 300, accuracy: 97, next_line: 5, ts: "2026-12-08T11:00:00+09:00" }));
    await appendResult(dir, rec({ text: "b.txt", completed: true, next_line: 0 }));
    const sum = await readSummaries(dir);
    expect(sum.get("a.txt")).toMatchObject({ plays: 2, best: { kpm: 300, accuracy: 97 }, progress: { sha1: "s1", nextLine: 5 } });
    expect(sum.get("b.txt")?.progress).toMatchObject({ nextLine: 0 });
  });

  it("문단 중간 위치(next_seg)도 이어 칠 위치에 들어간다", async () => {
    await appendResult(dir, rec({ next_line: 0, next_seg: 12 }));
    expect((await readSummaries(dir)).get("a.txt")?.progress).toMatchObject({ nextLine: 0, nextSeg: 12 });
  });

  it("기록이 없으면 빈 요약", async () => {
    expect((await readSummaries(dir)).size).toBe(0);
  });
});

describe("validateResult", () => {
  it("형식이 맞으면 통과하고, 아니면 오류", () => {
    expect(validateResult(rec())).toEqual({ ...rec(), next_seg: 0 });
    expect(() => validateResult({ ...rec(), next_seg: -1 })).toThrow();
    expect(() => validateResult({ ...rec(), kpm: "fast" })).toThrow();
    expect(() => validateResult({ ...rec(), mode: "x" })).toThrow();
    expect(() => validateResult(null)).toThrow();
  });
});
