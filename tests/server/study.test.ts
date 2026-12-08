import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Card } from "../../src/core/srs.ts";
import { createApp } from "../../src/server/app.ts";
import { addCards, due, getCards, readReviews, review } from "../../src/server/cards.ts";
import { DEFAULT_CONFIG } from "../../src/server/config.ts";

const ROOT = fileURLToPath(new URL("../fixtures/texts", import.meta.url));
const T0 = new Date("2026-12-08T00:00:00.000Z");
const at = (min: number) => new Date(T0.getTime() + min * 60000);
let dataDir = "";

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "nihongo-study-"));
});
afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

describe("카드 저장", () => {
  it("넣기·조회, 이미 있으면 tags만 합친다", async () => {
    const r1 = await addCards(dataDir, [{ key: "read:価格|かかく", tags: ["vocab"] }, { key: "hunum:価" }], T0);
    expect(r1.added).toBe(2);
    const r2 = await addCards(dataDir, [{ key: "read:価格|かかく", tags: ["text:a.txt"] }], at(5));
    expect(r2.added).toBe(0);
    expect(r2.cards[0]).toMatchObject({ added: T0.toISOString(), tags: ["vocab", "text:a.txt"] });
    expect((await getCards(dataDir, ["hunum:価", "hunum:無"])).map((c) => c.key)).toEqual(["hunum:価"]);
    expect(await getCards(dataDir)).toHaveLength(2);
  });

  it("틀린 카드는 10분 뒤 due에 다시 나온다 (05 K3)", async () => {
    await addCards(dataDir, [{ key: "read:価格|かかく" }, { key: "read:天気|てんき" }], T0);
    await review(dataDir, { key: "read:価格|かかく", result: 0, ms: 3000, typed: "kakau" }, at(1));
    await review(dataDir, { key: "read:天気|てんき", result: 2, ms: 1000, typed: "tenki" }, at(1));
    expect(await due(dataDir, { now: at(5) })).toEqual([]);
    expect((await due(dataDir, { now: at(11) })).map((c) => c.key)).toEqual(["read:価格|かかく"]);
    const log = await readReviews(dataDir);
    expect(log.map((l) => [l.key, l.result, l.typed])).toEqual([["read:価格|かかく", 0, "kakau"], ["read:天気|てんき", 2, "tenki"]]);
  });

  it("due: 답한 카드 먼저, 새 카드는 newLimit까지", async () => {
    await addCards(dataDir, ["read:一|いち", "read:二|に", "read:三|さん"].map((key) => ({ key })), T0);
    await review(dataDir, { key: "read:三|さん", result: 0, ms: 0, typed: "" }, T0);
    const d = await due(dataDir, { now: at(60), newLimit: 1 });
    expect(d.map((c) => c.key)).toEqual(["read:三|さん", "read:一|いち"]);
    expect(await due(dataDir, { now: at(60), n: 1 })).toHaveLength(1);
  });

  it("cards.json이 손상되면 로그로 다시 만든다", async () => {
    await addCards(dataDir, [{ key: "hunum:価", tags: ["kanken:6"] }, { key: "read:価格|かかく" }], T0);
    const before = await review(dataDir, { key: "hunum:価", result: 2, ms: 900, typed: "1" }, at(1));
    await writeFile(join(dataDir, "study", "cards.json"), "{망가짐");
    const cards = await getCards(dataDir);
    expect(cards.find((c) => c.key === "hunum:価")).toEqual(before);
    expect(cards.find((c) => c.key === "read:価格|かかく")).toMatchObject({ reps: 0, added: T0.toISOString() });
    // 다시 쓴 파일은 올바르다
    const f = JSON.parse(await readFile(join(dataDir, "study", "cards.json"), "utf8")) as { cards: Record<string, Card> };
    expect(Object.keys(f.cards).sort()).toEqual(["hunum:価", "read:価格|かかく"]);
  });

  it("동시에 답해도 기록과 상태가 맞는다", async () => {
    await Promise.all(["read:一|いち", "read:二|に", "read:三|さん", "read:四|よん"].map((key) => review(dataDir, { key, result: 2, ms: 1, typed: "" }, T0)));
    expect(await getCards(dataDir)).toHaveLength(4);
    expect(await readReviews(dataDir)).toHaveLength(4);
  });
});

describe("/api/study", () => {
  const mk = () => createApp({ ...DEFAULT_CONFIG, textsDir: ROOT, dataDir });
  const post = (app: ReturnType<typeof mk>, path: string, body: unknown) =>
    app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  it("넣기 → 조회 → due → 답하기", async () => {
    const app = mk();
    let res = await post(app, "/api/study/cards", { keys: ["read:価格|かかく", "hunum:価"], tags: ["vocab"] });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { added: number }).added).toBe(2);

    res = await app.request(`/api/study/cards?keys=${encodeURIComponent("hunum:価,read:無|む")}`);
    expect(((await res.json()) as { cards: Card[] }).cards.map((c) => c.key)).toEqual(["hunum:価"]);

    res = await app.request("/api/study/due?n=1");
    const d = (await res.json()) as { deck: string; cards: Card[] };
    expect(d.deck).toBe("due");
    expect(d.cards).toHaveLength(1);

    res = await post(app, "/api/study/review", { key: "hunum:価", result: 2, ms: 800, typed: "2" });
    expect(res.status).toBe(200);
    expect((await res.json()) as Card).toMatchObject({ key: "hunum:価", reps: 1, interval: 1 });

    res = await app.request("/api/study/due?deck=tag:vocab");
    expect(((await res.json()) as { cards: Card[] }).cards.map((c) => c.key)).toEqual(["read:価格|かかく"]);
  });

  it("잘못된 요청은 400", async () => {
    const app = mk();
    expect((await post(app, "/api/study/cards", { keys: ["価格"] })).status).toBe(400);
    expect((await post(app, "/api/study/cards", {})).status).toBe(400);
    expect((await post(app, "/api/study/review", { key: "hunum:価", result: 3, ms: 1 })).status).toBe(400);
    expect((await post(app, "/api/study/review", { key: "hunum:価", result: 1, ms: -1 })).status).toBe(400);
    expect((await app.request("/api/study/due?deck=nope")).status).toBe(400);
    expect((await app.request("/api/study/due?n=0")).status).toBe(400);
  });
});
