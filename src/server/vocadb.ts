/**
 * VocaDB 클라이언트 (docs/06 §10 T5, docs/04 §1, §5).
 * 검색 /api/songs?query=…&songTypes=Original&fields=Lyrics → 곡별 일본어 원문 가사 고르기
 * (translationType Original + cultureCodes에 ja) → 없으면 originalVersionId를 따라 원곡으로.
 * 로그인 없이 쓴다. fetch는 주입할 수 있다(테스트는 가짜 응답).
 */

export type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<Response>;

export type VocaLyrics = {
  id: number;
  value: string;
  source: string;
  url: string;
  translationType: string;
  cultureCodes: string[];
};

export type VocaSong = {
  id: number;
  name: string;
  /** "Original", "Cover", "Remix" … */
  songType: string;
  artistString: string;
  /** P명 (역할 Producer, 지원 제외). 없으면 artistString의 feat. 앞 */
  producers: string[];
  /** 가수 (역할 Vocalist). 없으면 artistString의 feat. 뒤 */
  singers: string[];
  originalVersionId?: number;
  publishDate?: string;
  lyrics: VocaLyrics[];
};

/** 검색 결과 한 줄 (가사 본문은 빼고 유무만). */
export type VocaSongSummary = Omit<VocaSong, "lyrics"> & { hasJapaneseLyrics: boolean };

export type JapaneseLyricsResult = {
  /** 고른 곡 */
  song: VocaSong;
  /** 가사를 찾은 곡 (원곡을 따라갔으면 원곡). 못 찾으면 null */
  lyricsSong: VocaSong | null;
  lyrics: VocaLyrics | null;
};

export class VocaDbError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

export const VOCADB_BASE = "https://vocadb.net";
const DEFAULT_UA = "nihongo-typing/0.1 (personal lyrics practice)";

export const songPageUrl = (id: number, base = VOCADB_BASE) => `${base}/S/${id}`;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const posInt = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : undefined);

function parseLyrics(v: unknown): VocaLyrics | null {
  if (!isObj(v) || posInt(v.id) === undefined) return null;
  return {
    id: v.id as number,
    value: str(v.value),
    source: str(v.source),
    url: str(v.url),
    translationType: str(v.translationType),
    cultureCodes: Array.isArray(v.cultureCodes) ? v.cultureCodes.filter((c): c is string => typeof c === "string") : [],
  };
}

/** categories는 "Producer" 또는 "Producer, Vocalist"처럼 쉼표로 이어진 문자열이다. */
const hasCategory = (a: Record<string, unknown>, cat: string) =>
  str(a.categories)
    .split(",")
    .map((s) => s.trim())
    .includes(cat);

/** API 응답의 곡 하나를 정리한다. id가 없으면 null. */
export function parseSong(v: unknown): VocaSong | null {
  if (!isObj(v)) return null;
  const id = posInt(v.id);
  if (id === undefined) return null;
  const artistString = str(v.artistString);
  const artists = Array.isArray(v.artists) ? v.artists.filter(isObj) : [];
  const nameOf = (a: Record<string, unknown>) => str(a.name) || (isObj(a.artist) ? str(a.artist.name) : "");
  const uniq = (xs: string[]) => [...new Set(xs.filter((x) => x !== ""))];
  let producers = uniq(artists.filter((a) => hasCategory(a, "Producer") && a.isSupport !== true).map(nameOf));
  let singers = uniq(artists.filter((a) => hasCategory(a, "Vocalist")).map(nameOf));
  // fields=Artists가 없을 때: "黒うさP feat. 初音ミク"
  const [before, after] = artistString.split(/\s+feat\.\s+/);
  if (producers.length === 0 && before) producers = uniq(before.split(/,\s*/).map((s) => s.trim()));
  if (singers.length === 0 && after) singers = uniq(after.split(/,\s*/).map((s) => s.trim()));
  const song: VocaSong = {
    id,
    name: str(v.name) || str(v.defaultName),
    songType: str(v.songType),
    artistString,
    producers,
    singers,
    lyrics: Array.isArray(v.lyrics) ? v.lyrics.map(parseLyrics).filter((l): l is VocaLyrics => l !== null) : [],
  };
  const orig = posInt(v.originalVersionId);
  if (orig !== undefined && orig !== id) song.originalVersionId = orig;
  if (str(v.publishDate)) song.publishDate = str(v.publishDate);
  return song;
}

const isJa = (code: string) => /^ja(-|$)/i.test(code);
const hasKana = (s: string) => /[ぁ-ゖァ-ヺ]/u.test(s);

/**
 * 일본어 원문 가사를 고른다. translationType Original이고 cultureCodes에 ja가 있는 것.
 * 없으면 언어 코드가 빈 Original 중 가나가 든 것. 여럿이면 긴 것.
 */
export function pickJapaneseOriginal(lyrics: readonly VocaLyrics[]): VocaLyrics | null {
  const orig = lyrics.filter((l) => l.translationType === "Original" && l.value.trim() !== "");
  const byLen = (a: VocaLyrics, b: VocaLyrics) => b.value.length - a.value.length;
  const ja = orig.filter((l) => l.cultureCodes.some(isJa)).sort(byLen);
  if (ja[0]) return ja[0];
  const unknown = orig.filter((l) => l.cultureCodes.every((c) => c.trim() === "") && hasKana(l.value)).sort(byLen);
  return unknown[0] ?? null;
}

export function summarize(song: VocaSong): VocaSongSummary {
  const { lyrics, ...rest } = song;
  return { ...rest, hasJapaneseLyrics: pickJapaneseOriginal(lyrics) !== null };
}

export type VocaDbClientOptions = {
  fetch?: FetchLike;
  baseUrl?: string;
  userAgent?: string;
  /** 요청 하나의 상한(ms). 기본 15초 */
  timeoutMs?: number;
};

export type SearchOptions = {
  /** 기본 "Original". 빈 문자열이면 모든 종류 */
  songTypes?: string;
  maxResults?: number;
  start?: number;
  /** 이 아티스트(P)의 곡만. 있으면 검색어 없이도 찾는다 */
  artistId?: number;
  /** VocaDB 정렬: RatingScore(인기), PublishDate(최신), Name 등. 기본은 VocaDB 기본값 */
  sort?: string;
};

/** P(아티스트) 검색 결과 */
export type VocaArtist = { id: number; name: string; artistType: string; additionalNames: string; url: string };

/** P 검색에서 묻는 아티스트 종류. 노래하는 쪽(Vocalist 등)은 뺀다 */
const PRODUCER_TYPES = "Producer,Circle,OtherGroup,Band,CoverArtist";

/** 'deco27' → 'deco 27': 실제 이름(DECO*27)의 기호를 모를 때 글자·숫자 경계로 나눠 단어로 찾는다 */
export function artistQueryWords(q: string): string {
  return q
    .replace(/([\p{L}])(\p{N})/gu, "$1 $2")
    .replace(/(\p{N})([\p{L}])/gu, "$1 $2")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export type VocaDbClient = {
  /** 곡 검색. 제목 검색이거나(query), 아티스트의 곡(opts.artistId) */
  searchSongs(query: string, opts?: SearchOptions): Promise<{ items: VocaSong[]; totalCount: number }>;
  /** P(아티스트) 검색. 팔로워 순. 없으면 글자·숫자 경계를 띄워 단어로 한 번 더 */
  searchArtists(query: string, opts?: { maxResults?: number }): Promise<VocaArtist[]>;
  getSong(id: number): Promise<VocaSong>;
  /** 곡의 일본어 원문 가사. 없으면 originalVersionId를 따라 최대 maxDepth번 원곡으로 간다. */
  findJapaneseLyrics(id: number, maxDepth?: number): Promise<JapaneseLyricsResult>;
};

export function createVocaDbClient(opts: VocaDbClientOptions = {}): VocaDbClient {
  const doFetch: FetchLike = opts.fetch ?? ((url, init) => fetch(url, init));
  const base = (opts.baseUrl ?? VOCADB_BASE).replace(/\/+$/, "");
  const headers = { Accept: "application/json", "User-Agent": opts.userAgent ?? DEFAULT_UA };
  const timeoutMs = opts.timeoutMs ?? 15_000;

  async function getJson(path: string, params: Record<string, string>): Promise<unknown> {
    const url = `${base}${path}?${new URLSearchParams(params).toString()}`;
    let res: Response;
    try {
      res = await doFetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      throw new VocaDbError(`VocaDB에 연결할 수 없습니다: ${(e as Error).message}`);
    }
    if (res.status === 404) throw new VocaDbError("VocaDB에 없는 곡입니다", 404);
    if (!res.ok) throw new VocaDbError(`VocaDB 응답 오류 (${res.status})`, res.status);
    try {
      return await res.json();
    } catch {
      throw new VocaDbError("VocaDB 응답이 JSON이 아닙니다", res.status);
    }
  }

  const songFields = { fields: "Lyrics,Artists", lang: "Japanese" };

  async function getSong(id: number): Promise<VocaSong> {
    if (!Number.isInteger(id) || id <= 0) throw new VocaDbError(`잘못된 곡 id: ${id}`, 400);
    const song = parseSong(await getJson(`/api/songs/${id}`, songFields));
    if (!song) throw new VocaDbError("VocaDB 곡 응답 모양이 다릅니다");
    return song;
  }

  return {
    async searchSongs(query, so = {}) {
      const q = query.trim();
      if (q === "" && so.artistId === undefined) return { items: [], totalCount: 0 };
      const params: Record<string, string> = {
        ...(q !== "" ? { query: q, nameMatchMode: "Auto" } : {}),
        ...songFields,
        maxResults: String(Math.min(Math.max(so.maxResults ?? 20, 1), 50)),
        start: String(Math.max(so.start ?? 0, 0)),
        getTotalCount: "true",
      };
      if (so.artistId !== undefined) params["artistId[]"] = String(so.artistId);
      if (so.sort) params.sort = so.sort;
      const types = so.songTypes ?? "Original";
      if (types !== "") params.songTypes = types;
      const body = await getJson("/api/songs", params);
      if (!isObj(body) || !Array.isArray(body.items)) throw new VocaDbError("VocaDB 검색 응답 모양이 다릅니다");
      const items = body.items.map(parseSong).filter((s): s is VocaSong => s !== null);
      const total = typeof body.totalCount === "number" ? body.totalCount : items.length;
      return { items, totalCount: total };
    },

    async searchArtists(query, ao = {}) {
      const q = query.trim();
      if (q === "") return [];
      const ask = async (query: string, nameMatchMode: string) => {
        const body = await getJson("/api/artists", {
          query,
          nameMatchMode,
          artistTypes: PRODUCER_TYPES,
          sort: "FollowerCount",
          fields: "AdditionalNames",
          maxResults: String(Math.min(Math.max(ao.maxResults ?? 10, 1), 50)),
        });
        if (!isObj(body) || !Array.isArray(body.items)) throw new VocaDbError("VocaDB 아티스트 응답 모양이 다릅니다");
        return body.items.filter(isObj).flatMap((a): VocaArtist[] => {
          const id = posInt(a.id);
          if (id === undefined) return [];
          return [{ id, name: str(a.name), artistType: str(a.artistType), additionalNames: str(a.additionalNames), url: `${base}/Ar/${id}` }];
        });
      };
      const first = await ask(q, "Auto");
      if (first.length > 0) return first;
      const words = artistQueryWords(q);
      return words !== "" && words !== q ? ask(words, "Words") : [];
    },

    getSong,

    async findJapaneseLyrics(id, maxDepth = 3) {
      const song = await getSong(id);
      let cur = song;
      const seen = new Set([cur.id]);
      for (let depth = 0; ; depth++) {
        const lyrics = pickJapaneseOriginal(cur.lyrics);
        if (lyrics) return { song, lyricsSong: cur, lyrics };
        const next = cur.originalVersionId;
        if (next === undefined || seen.has(next) || depth >= maxDepth) return { song, lyricsSong: null, lyrics: null };
        seen.add(next);
        cur = await getSong(next);
      }
    },
  };
}
