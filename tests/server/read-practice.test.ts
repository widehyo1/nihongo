import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { READING_WEAK_TAG } from "../../src/core/readPractice.ts";
import { createApp } from "../../src/server/app.ts";
import { addCards, getCards, review } from "../../src/server/cards.ts";
import { DEFAULT_CONFIG } from "../../src/server/config.ts";
import type { StudyNext } from "../../src/server/ext/study.ts";

const ROOT = fileURLToPath(new URL("../fixtures/texts", import.meta.url));
let dataDir = "";

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "nihongo-rp-"));
});
afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

describe("독음 연습 세션 API 및 복습 덱 연동", () => {
  const mk = () => createApp({ ...DEFAULT_CONFIG, textsDir: ROOT, dataDir });
  const post = (app: ReturnType<typeof mk>, path: string, body: unknown) =>
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  it("세션 기록을 저장하고 글 id별로 최신순 조회한다", async () => {
    const app = mk();
    const res1 = await post(app, "/api/read-practice/sessions", {
      textId: "a.txt",
      title: "글 A",
      totalLines: 3,
      reachedLine: 2,
      completed: true,
      items: [
        {
          line: 0,
          from: 0,
          to: 0,
          surface: "激怒",
          contextReading: "げきど",
          basic: "激怒",
          basicReading: "げきど",
          cardKey: "read:激怒|げきど",
          rating: "recognized_by_reading",
          furiganaMode: "selected",
          furiganaShown: true,
          at: "2026-12-31T00:00:00.000Z",
        },
      ],
    });
    expect(res1.status).toBe(200);

    const res2 = await post(app, "/api/read-practice/sessions", {
      textId: "b.txt",
      title: "글 B",
      totalLines: 1,
      reachedLine: 0,
      completed: false,
      items: [],
    });
    expect(res2.status).toBe(200);

    const all = (await (await app.request("/api/read-practice/sessions")).json()) as {
      sessions: { textId: string }[];
    };
    expect(all.sessions.map((s) => s.textId)).toEqual(["b.txt", "a.txt"]);

    const onlyA = (await (await app.request("/api/read-practice/sessions?id=a.txt")).json()) as {
      sessions: { textId: string; items: { cardKey?: string }[] }[];
    };
    expect(onlyA.sessions).toHaveLength(1);
    expect(onlyA.sessions[0]!.items[0]!.cardKey).toBe("read:激怒|げきど");
  });

  it("잘못된 평가 상태나 카드 키는 400을 반환한다", async () => {
    const app = mk();
    const res = await post(app, "/api/read-practice/sessions", {
      textId: "a.txt",
      title: "글 A",
      totalLines: 1,
      reachedLine: 0,
      completed: true,
      items: [
        {
          line: 0,
          from: 0,
          to: 0,
          surface: "激怒",
          contextReading: "げきど",
          cardKey: "bad-key",
          rating: "hesitated",
          furiganaMode: "selected",
          furiganaShown: true,
          at: "2026-12-31T00:00:00.000Z",
        },
      ],
    });
    expect(res.status).toBe(400);
  });

  it("reading-weak 등록은 기존 카드의 SRS 이력을 보존하고 tag:reading-weak 덱에서 출제된다", async () => {
    const app = mk();
    const t0 = new Date("2026-12-01T00:00:00.000Z");
    await addCards(dataDir, [{ key: "read:激怒|げきど", tags: ["vocab"] }], t0);
    const reviewed = await review(
      dataDir,
      { key: "read:激怒|げきど", result: 2, ms: 1200, typed: "gekido" },
      t0,
    );

    // 같은 카드에 reading-weak + text 태그 추가 + 신규 카드 1개 추가
    const res = await post(app, "/api/study/cards", {
      cards: [
        { key: "read:激怒|げきど", tags: [READING_WEAK_TAG, "text:a.txt"] },
        { key: "read:頷く|うなずく", tags: [READING_WEAK_TAG, "text:a.txt"] },
      ],
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { added: number };
    expect(body.added).toBe(1);

    const cards = await getCards(dataDir, ["read:激怒|げきど", "read:頷く|うなずく"]);
    const existing = cards.find((c) => c.key === "read:激怒|げきど")!;
    // 기존 SRS 이력(reps, interval, due, ease)이 덮어쓰이지 않는다
    expect(existing.reps).toBe(reviewed.reps);
    expect(existing.interval).toBe(reviewed.interval);
    expect(existing.due).toBe(reviewed.due);
    expect(existing.ease).toBe(reviewed.ease);
    expect(existing.tags).toEqual(["vocab", READING_WEAK_TAG, "text:a.txt"]);

    // 사전이 없어도 tag:reading-weak 덱에서 read 카드가 출제된다
    const nextRes = await app.request(
      `/api/study/next?deck=${encodeURIComponent(`tag:${READING_WEAK_TAG}`)}`,
    );
    expect(nextRes.status).toBe(200);
    const next = (await nextRes.json()) as StudyNext;
    expect(next.questions.map((q) => q.key).sort()).toEqual(["read:激怒|げきど", "read:頷く|うなずく"]);
  });
});
