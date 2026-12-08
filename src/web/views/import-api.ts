/** 가져오기 API 호출 (docs/06 §4.2, T7·T8·T20). 서버 쪽은 src/server/ext/importer.ts. */
import type { ParenReading } from "../../core/lyrics.ts";

export type SongOut = {
  id: number;
  name: string;
  songType: string;
  artistString: string;
  producers: string[];
  singers: string[];
  originalVersionId?: number;
  publishDate?: string;
  hasJapaneseLyrics: boolean;
  songUrl: string;
  /** 이미 가져온 글 id */
  imported: string | null;
};

export type ImportSource = {
  kind: "vocadb" | "fandom" | "paste";
  songId?: number;
  originalSongId?: number;
  lyricsId?: number;
  url?: string;
  lyricsSource?: string;
  lyricsUrl?: string;
  license?: string;
};

/** 미리보기 공통 모양 (VocaDB·Fandom). 붙여넣기는 화면에서 만든다. */
export type PreviewData = {
  raw: string;
  points: ParenReading[];
  text: string;
  title: string;
  producer: string;
  singers: string[];
  folder: string;
  name: string;
  id: string;
  exists: boolean;
  source: ImportSource;
};

export type VocaPreview = PreviewData & { song: SongOut; lyricsSong: SongOut; lyrics: { id: number; source: string; url: string } };
export type FandomPage = { key: string; title: string; url: string; imported: string | null };
export type FandomPreview = PreviewData & { page: FandomPage; imported: string | null };

export type SaveBody = {
  text: string;
  folder?: string;
  name?: string;
  title?: string;
  producer?: string;
  singers?: string[];
  tags?: string[];
  source: ImportSource;
};

/** 오류 응답의 나머지 칸(예: 가사 없음 404의 song)을 함께 싣는다. */
export class ApiError extends Error {
  readonly status: number;
  readonly body: Record<string, unknown>;
  constructor(message: string, status: number, body: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function call<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let out: Record<string, unknown>;
  try {
    out = (await res.json()) as Record<string, unknown>;
  } catch {
    throw new ApiError(`${res.status} ${url}`, res.status, {});
  }
  if (!res.ok) throw new ApiError(typeof out.error === "string" ? out.error : `${res.status} ${url}`, res.status, out);
  return out as T;
}

/** P(아티스트) 검색 결과 */
export type ArtistOut = { id: number; name: string; artistType: string; additionalNames: string; url: string };

export const importApi = {
  /** 제목 검색(q) 또는 P의 곡(artist, sort) */
  search: (q: string, opts: { all?: boolean; start?: number; max?: number; artist?: number; sort?: "popular" | "new" } = {}) =>
    call<{ items: SongOut[]; totalCount: number }>(
      `/api/import/search?${new URLSearchParams({
        q,
        types: opts.all ? "all" : "Original,Remaster",
        start: String(opts.start ?? 0),
        max: String(opts.max ?? 20),
        ...(opts.artist !== undefined ? { artist: String(opts.artist), sort: opts.sort ?? "popular" } : {}),
      })}`,
    ),
  artists: (q: string) => call<{ items: ArtistOut[] }>(`/api/import/artists?q=${encodeURIComponent(q)}`),
  preview: (songId: number) => call<VocaPreview>(`/api/import/preview?song=${songId}`),
  fandomSearch: (q: string) => call<{ items: (FandomPage & { imported: string | null })[] }>(`/api/import/fandom/search?q=${encodeURIComponent(q)}`),
  fandomPreview: (title: string) => call<FandomPreview>(`/api/import/fandom/preview?title=${encodeURIComponent(title)}`),
  save: (b: SaveBody) => call<{ id: string; sha1: string; meta: Record<string, unknown> }>("/api/import/save", b),
};
