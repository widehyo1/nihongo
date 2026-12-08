/** 학습 화면의 서버 호출 (docs/05 §6, T18). 서버 쪽은 src/server/ext/study.ts. */
import type { Question } from "../core/quiz.ts";
import type { Card, ReviewResult } from "../core/srs.ts";

export type { Question };

export type StudyNext = {
  deck: string;
  questions: Question[];
  usualKpm: { romaji: number; ime: number };
  dict: boolean;
  hint: string | null;
  skipped: number;
};

export type ReviewBody = { key: string; result: ReviewResult; ms: number; typed: string; tags?: string[] };

async function json<T>(res: Response, what: string): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `${what} 실패: ${res.status}`);
  return body;
}

export const studyApi = {
  /** 덱의 문제 n개(기본 20) */
  next: async (deck: string, n = 20): Promise<StudyNext> =>
    json<StudyNext>(await fetch(`/api/study/next?deck=${encodeURIComponent(deck)}&n=${n}`), "문제 가져오기"),
  /** 답 하나. 덱이 즉석으로 만든 카드는 tags를 함께 보내 저장한다 */
  review: async (body: ReviewBody): Promise<Card> =>
    json<Card>(
      await fetch("/api/study/review", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      "답 저장",
    ),
};
