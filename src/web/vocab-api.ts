/**
 * 단어장 API 호출 (src/server/ext/vocab.ts, T17)과 사전 패널의 '단어장에 넣기' 받기. api.ts는 고치지 않고 여기 둔다.
 */
import type { DictAddVocabDetail } from "./dictPanel.ts";
import "./views/vocab.css";

export type Card = { key: string; kind: string; added: string; due: string; interval: number; ease: number; reps: number; lapses: number; last?: string; tags?: string[] };
export type VocabContext = { textId: string; line: number; text: string; added: string };
export type VocabWord = { key: string; word: string; reading: string; meaning: string; tags: string[]; added: string; contexts: VocabContext[] };
/** 목록 한 줄. texts = 나온 글 수, mastery = 카드 숙련도 평균(0..1, 카드가 없으면 null), due = 복습 대상 */
export type VocabItem = VocabWord & { texts: number; mastery: number | null; due: boolean };
export type VocabSentence = { id: string; title: string; line: number; text: string; surfaces: string[]; saved: boolean };
export type VocabMark = { line: number; start: number; end: number; key: string; due: boolean };
export type VocabList = { words: VocabItem[]; tags: string[]; texts: { id: string; title: string; count: number }[] };
export type VocabAdd = {
  key: string;
  meaning?: string;
  context?: { textId: string; line: number; text?: string } | null;
  tags?: string[];
};

async function call<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const out = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(out.error ?? `${res.status} ${url}`);
  return out;
}

const q = (k: string) => encodeURIComponent(k);

export const vocabApi = {
  list: (f: { text?: string | null; tag?: string | null } = {}) => {
    const p = new URLSearchParams();
    if (f.text) p.set("text", f.text);
    if (f.tag) p.set("tag", f.tag);
    const s = p.toString();
    return call<VocabList>(`/api/vocab${s ? `?${s}` : ""}`);
  },
  word: (key: string) => call<{ word: VocabItem; sentences: VocabSentence[] }>(`/api/vocab/word?key=${q(key)}`),
  add: (body: VocabAdd) => call<{ word: VocabWord; created: boolean; cards: Card[]; addedCards: number }>("/api/vocab", "POST", body),
  update: (key: string, patch: { meaning?: string; tags?: string[] }) => call<{ word: VocabWord }>(`/api/vocab?key=${q(key)}`, "PATCH", patch),
  remove: (key: string) => call<{ removed: boolean }>(`/api/vocab?key=${q(key)}`, "DELETE"),
  marks: (id: string) => call<{ id: string; sha1: string; marks: VocabMark[] }>(`/api/vocab/marks?id=${q(id)}`),
};

/** 잠깐 떴다 사라지는 알림. role=status는 쓰지 않는다(읽기 화면 e2e의 getByRole("status")와 겹치지 않게) */
export function toast(text: string, error = false): void {
  const el = document.createElement("div");
  el.className = `vocab-toast${error ? " error" : ""}`;
  el.setAttribute("aria-live", "polite");
  el.textContent = text;
  document.body.append(el);
  setTimeout(() => el.remove(), 2500);
}

/** 이미 처리한 이벤트. 여러 곳(화면과 전역)에서 들어도 한 번만 넣는다 */
const handled = new WeakSet<Event>();

/**
 * 'dict-add-vocab' 이벤트(사전 패널 [단어장에 넣기], T14)를 받아 단어장에 넣는다.
 * 문맥 = 패널을 연 글·줄. detail.meaning(고른 뜻 한 줄)이 있으면 쓰고, 없으면 서버가 사전 첫 뜻을 채운다.
 * 넣었으면 결과를, 이미 처리했거나 실패하면 null을 돌려준다.
 */
export async function handleAddVocab(e: Event): Promise<VocabWord | null> {
  if (handled.has(e)) return null;
  handled.add(e);
  const d = (e as CustomEvent<DictAddVocabDetail>).detail;
  if (!d?.key) return null;
  try {
    const out = await vocabApi.add({
      key: d.key,
      ...(d.meaning ? { meaning: d.meaning } : {}),
      context: d.context ? { textId: d.context.textId, line: d.context.line, ...(d.context.text ? { text: d.context.text } : {}) } : null,
    });
    toast(
      out.created
        ? `단어장에 넣었습니다: ${out.word.word}${d.meaning ? ` — ${d.meaning}` : ""}`
        : d.meaning
          ? `뜻을 바꿨습니다: ${out.word.word} — ${d.meaning}`
          : `이미 단어장에 있습니다: ${out.word.word}`,
    );
    return out.word;
  } catch (err) {
    toast(`단어장에 넣지 못했습니다: ${(err as Error).message}`, true);
    return null;
  }
}
