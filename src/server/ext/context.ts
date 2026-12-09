/**
 * 확장 모듈(docs/06 §10의 T1~T20) 공통 문맥. 각 모듈은 src/server/ext/<이름>.ts 의 register()로 라우트를 단다.
 * 라우트 접두어는 모듈마다 고유하게 쓴다(/api/folders, /api/import, /api/dict, /api/words, /api/vocab, /api/study, /api/kanji).
 * /api/texts/:id{.+} 는 탐욕 매칭이라 그 아래에 경로를 새로 만들지 않는다(글 id는 쿼리 ?id= 로 받는다).
 */
import type { Hono } from "hono";
import type { FetchLike } from "../dict/index.ts";
import type { ReadingProvider } from "../reading.ts";

export type ExtContext = {
  /** 현재 설정의 절대 경로(설정 화면에서 바뀔 수 있으므로 매번 부른다) */
  paths(): { textsDir: string; dataDir: string };
  getProvider(): Promise<ReadingProvider>;
  /** 사전 내려받기에 쓸 fetch(테스트는 가짜를 넣는다). 없으면 전역 fetch */
  dictFetch?: FetchLike;
};

export type Register = (app: Hono, ctx: ExtContext) => void;
