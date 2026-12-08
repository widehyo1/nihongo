/**
 * Vocaloid Lyrics Wiki (Fandom) 클라이언트 (docs/06 §4.2, §10 T20, docs/04 §2).
 * 페이지·api.php는 막혀 있고 rest.php(MediaWiki REST API)만 열려 있다.
 * - 페이지 원문: GET /rest.php/v1/page/<제목> → {key, title, license, source(위키 원문)}. 넘겨주기(#REDIRECT)는 따라간다.
 * - 제목 검색: GET /rest.php/v1/search/title?q=… (로마자·넘겨주기 제목의 앞부분으로 찾는다. 본문 검색은 비어 온다)
 * 가사는 ==Lyrics== 아래 표에서 'Japanese' 열을 뽑는다. {{ruby|漢字|かんじ}}는 漢字（かんじ）로 바꿔
 * 가져오기 미리보기의 괄호 읽기 변환(core/lyrics.ts)을 그대로 거치게 한다. 라이선스는 CC BY-SA.
 * fetch는 주입할 수 있다(테스트는 가짜 응답).
 */
import { isKanji } from "../core/text.ts";
import type { FetchLike } from "./vocadb.ts";

export const FANDOM_BASE = "https://vocaloidlyrics.fandom.com";
const DEFAULT_UA = "nihongo-typing/0.1 (personal lyrics practice)";

export class FandomError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

export type FandomPage = {
  /** 주소에 쓰는 열쇠 (빈칸은 _) */
  key: string;
  title: string;
  /** 위키 원문 */
  source: string;
  /** 라이선스 이름 (예: CC-BY-SA) */
  license: string;
  licenseUrl: string;
  /** 사람이 보는 페이지 주소 */
  url: string;
};

export type FandomSearchItem = { key: string; title: string; url: string };

export type FandomSong = {
  /** 일본어 원문 가사(줄바꿈 \n). 못 찾으면 null */
  lyrics: string | null;
  /** 곡명 (정보 상자 songtitle, 없으면 페이지 제목의 괄호 앞) */
  title: string;
  producer: string;
  singers: string[];
};

export const pageUrl = (key: string, base = FANDOM_BASE) =>
  `${base}/wiki/${encodeURIComponent(key.replace(/ /g, "_")).replace(/%2F/g, "/")}`;

/** 제목 또는 페이지 주소 → 제목. 주소면 /wiki/ 뒤를 쓴다. */
export function titleFromInput(input: string): string {
  const s = input.trim();
  const m = /^https?:\/\/[^/]*fandom\.com\/(?:[a-z-]+\/)?wiki\/([^?#]+)/i.exec(s);
  if (m) {
    try {
      return decodeURIComponent(m[1]!).replace(/_/g, " ");
    } catch {
      return m[1]!.replace(/_/g, " ");
    }
  }
  return s.replace(/_/g, " ");
}

// ── 위키 원문 정리 ─────────────────────────────

const ENTITIES: Readonly<Record<string, string>> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'" };

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (all, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : all;
    }
    return ENTITIES[e.toLowerCase()] ?? all;
  });
}

/** 루비 하나: 끝이 한자면 漢字（かんじ）(변환 지점으로 잡힘), 아니면 ｜기준＜읽기＞. */
function rubyText(base: string, reading: string): string {
  const b = base.trim();
  const r = reading.trim();
  if (b === "" || r === "") return b;
  const last = [...b].at(-1)!;
  return isKanji(last) ? `${b}（${r}）` : `｜${b}＜${r}＞`;
}

/** {{…}}를 안쪽부터 바꾼다. ruby 틀은 읽기로, 나머지 틀은 지운다. */
function replaceTemplates(s: string): string {
  let prev = "";
  let cur = s;
  while (cur !== prev) {
    prev = cur;
    cur = cur.replace(/\{\{([^{}]*)\}\}/g, (_all, inner: string) => {
      const parts = inner.split("|");
      const name = parts[0]!.trim().toLowerCase();
      if ((name === "ruby" || name === "furigana") && parts.length >= 3) return rubyText(parts[1]!, parts[2]!);
      return "";
    });
  }
  return cur;
}

/** 위키 문법을 걷어 낸 글. <br>은 줄바꿈으로. */
export function cleanWikiText(s: string): string {
  let t = s
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<ref\b[^>]*\/>/gi, "")
    .replace(/<ref\b[^>]*>[\s\S]*?<\/ref>/gi, "")
    .replace(/<ruby\b[^>]*>([\s\S]*?)<\/ruby>/gi, (_a, inner: string) => {
      const base = inner.replace(/<rp\b[^>]*>[\s\S]*?<\/rp>/gi, "").replace(/<rt\b[^>]*>[\s\S]*?<\/rt>/gi, "");
      const rt = /<rt\b[^>]*>([\s\S]*?)<\/rt>/i.exec(inner)?.[1] ?? "";
      return rubyText(base.replace(/<[^>]+>/g, ""), rt.replace(/<[^>]+>/g, ""));
    });
  t = replaceTemplates(t);
  t = t
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/\[(?:https?:)?\/\/[^\s\]]+\s+([^\]]*)\]/g, "$1")
    .replace(/\[(?:https?:)?\/\/[^\s\]]+\]/g, "")
    .replace(/'{2,}/g, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?[a-z][^>]*>/gi, "");
  return decodeEntities(t);
}

// ── 표 ─────────────────────────────

/** 칸 하나의 속성(style="…" | 내용)을 뗀다. [[…|…]]·{{…|…}} 안의 |는 속성 구분이 아니다. */
function stripCellAttrs(cell: string): string {
  let depth = 0;
  for (let i = 0; i < cell.length; i++) {
    const two = cell.slice(i, i + 2);
    if (two === "[[" || two === "{{") {
      depth++;
      i++;
    } else if (two === "]]" || two === "}}") {
      depth = Math.max(0, depth - 1);
      i++;
    } else if (cell[i] === "|" && depth === 0) {
      const attrs = cell.slice(0, i);
      // 속성처럼 보일 때만(= 이 있다) 뗀다
      return /=/.test(attrs) && !/[ぁ-ゖァ-ヺ\p{Script=Han}]/u.test(attrs) ? cell.slice(i + 1) : cell;
    }
  }
  return cell;
}

/** 한 줄의 칸들을 나눈다(|a||b, !a!!b). [[…|…]]·{{…|…}} 안의 ||는 나누지 않는다. */
function splitCells(line: string, sep: "||" | "!!"): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < line.length; i++) {
    const two = line.slice(i, i + 2);
    if (two === "[[" || two === "{{") {
      depth++;
      i++;
    } else if (two === "]]" || two === "}}") {
      depth = Math.max(0, depth - 1);
      i++;
    } else if (two === sep && depth === 0) {
      out.push(line.slice(start, i));
      start = i + 2;
      i++;
    }
  }
  out.push(line.slice(start));
  return out;
}

type Cell = { text: string; header: boolean; colspan: number };
export type WikiTable = { rows: Cell[][] };

/** 틀 깊이를 세면서 다음 줄 단위로 끊는다(칸 안의 틀이 여러 줄이어도 한 칸). */
function tableLines(body: string): string[] {
  const out: string[] = [];
  let buf = "";
  let depth = 0;
  for (const line of body.split("\n")) {
    buf = buf === "" && depth === 0 ? line : `${buf}\n${line}`;
    depth += (line.match(/\{\{/g) ?? []).length - (line.match(/\}\}/g) ?? []).length;
    if (depth <= 0) {
      out.push(buf);
      buf = "";
      depth = 0;
    }
  }
  if (buf !== "") out.push(buf);
  return out;
}

/** 위키 표({| … |})들을 칸으로 나눈다. 안쪽 표는 건너뛴다. */
export function parseTables(wikitext: string): WikiTable[] {
  const tables: WikiTable[] = [];
  const lines = tableLines(wikitext);
  let cur: WikiTable | null = null;
  let row: Cell[] = [];
  let nested = 0;
  const push = (raw: string, header: boolean) => {
    const span = /colspan\s*=\s*"?(\d+)/i.exec(raw.split("|")[0] ?? "");
    row.push({ text: stripCellAttrs(raw), header, colspan: span ? Number(span[1]) : 1 });
  };
  for (const line of lines) {
    const t = line.replace(/^[ \t]+/, "");
    if (t.startsWith("{|")) {
      if (cur) nested++;
      else {
        cur = { rows: [] };
        row = [];
      }
      continue;
    }
    if (!cur) continue;
    if (nested > 0) {
      if (t.startsWith("|}")) nested--;
      continue;
    }
    if (t.startsWith("|}")) {
      if (row.length > 0) cur.rows.push(row);
      tables.push(cur);
      cur = null;
      continue;
    }
    if (t.startsWith("|-")) {
      if (row.length > 0) cur.rows.push(row);
      row = [];
      continue;
    }
    if (t.startsWith("|+")) continue; // 표 제목
    if (t.startsWith("!")) {
      for (const c of splitCells(t.slice(1), "!!")) push(c, true);
      continue;
    }
    if (t.startsWith("|")) {
      for (const c of splitCells(t.slice(1), "||")) push(c, false);
      continue;
    }
    // 앞 칸이 이어지는 줄
    const last = row.at(-1);
    if (last) last.text += `\n${line}`;
  }
  return tables;
}

const JA_HEADER = /japanese|日本語|kanji|original/i;
const OTHER_HEADER = /romaji|romanization|english|translation|official/i;

/** 표에서 일본어 원문 열을 뽑는다. 머리 줄에 Japanese가 있는 열, 없으면 첫 열(가나가 있을 때만). */
export function lyricsFromTable(table: WikiTable): string | null {
  if (table.rows.length === 0) return null;
  const first = table.rows[0]!;
  const heads = first.map((c) => cleanWikiText(c.text).trim());
  let col = heads.findIndex((h) => JA_HEADER.test(h) && !OTHER_HEADER.test(h));
  const hasHeader = first.every((c) => c.header) || heads.some((h) => JA_HEADER.test(h) || OTHER_HEADER.test(h));
  if (col < 0) col = 0;
  const rows = hasHeader ? table.rows.slice(1) : table.rows;
  const out: string[] = [];
  for (const r of rows) {
    // colspan으로 여러 열을 덮는 줄(대개 빈 줄)은 그 칸을 쓴다
    let cell: Cell | undefined;
    let x = 0;
    for (const c of r) {
      if (col >= x && col < x + c.colspan) {
        cell = c;
        break;
      }
      x += c.colspan;
    }
    if (!cell) {
      out.push("");
      continue;
    }
    const cleaned = cleanWikiText(cell.text);
    // <br />만 든 칸은 빈 줄 하나
    if (cleaned.trim() === "") out.push("");
    else out.push(...cleaned.split("\n").map((l) => l.replace(/^[ \t]+|[ \t]+$/g, "")));
  }
  const joined = out.join("\n").replace(/^\n+|\n+$/g, "");
  if (!/[ぁ-ゖァ-ヺ\p{Script=Han}]/u.test(joined)) return null;
  return joined;
}

/** ==Lyrics== 절의 원문. 없으면 전체. */
function lyricsSection(wikitext: string): string {
  const m = /^==\s*Lyrics\s*==\s*$/im.exec(wikitext);
  if (!m) return wikitext;
  const rest = wikitext.slice(m.index + m[0].length);
  const next = /^==[^=].*==\s*$/m.exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}

/** {{Lyrics|…}} 틀(한 언어만 있는 곡). 가나가 있을 때만. */
function lyricsTemplate(section: string): string | null {
  const start = section.search(/\{\{\s*Lyrics\s*\|/i);
  if (start < 0) return null;
  let depth = 0;
  for (let i = start; i < section.length - 1; i++) {
    const two = section.slice(i, i + 2);
    if (two === "{{") {
      depth++;
      i++;
    } else if (two === "}}") {
      depth--;
      i++;
      if (depth === 0) {
        const inner = section.slice(start + 2, i - 1).replace(/^\s*Lyrics\s*\|/i, "");
        const text = cleanWikiText(inner)
          .split("\n")
          .map((l) => l.replace(/^[ \t]+|[ \t]+$/g, ""))
          .join("\n")
          .replace(/^\n+|\n+$/g, "");
        return /[ぁ-ゖァ-ヺ]/u.test(text) ? text : null;
      }
    }
  }
  return null;
}

/** 위키 원문에서 일본어 원문 가사를 뽑는다. ==Lyrics== 아래 표를 먼저, 없으면 문서 전체의 표, 그다음 {{Lyrics|…}}. */
export function extractJapaneseLyrics(wikitext: string): string | null {
  const src = wikitext.replace(/\r\n?/g, "\n");
  const section = lyricsSection(src);
  for (const scope of section === src ? [src] : [section, src]) {
    for (const t of parseTables(scope)) {
      const l = lyricsFromTable(t);
      if (l) return l;
    }
  }
  return lyricsTemplate(section);
}

// ── 정보 상자 ─────────────────────────────

/** {{Infobox Song …}}의 칸들. 칸 안의 틀·링크 속 |는 칸 구분이 아니다. */
export function parseInfobox(wikitext: string): Record<string, string> {
  const m = /\{\{\s*Infobox[ _]Song\b/i.exec(wikitext);
  if (!m) return {};
  let depth = 0;
  let end = wikitext.length;
  for (let i = m.index; i < wikitext.length - 1; i++) {
    const two = wikitext.slice(i, i + 2);
    if (two === "{{" || two === "[[") {
      depth++;
      i++;
    } else if (two === "}}" || two === "]]") {
      depth--;
      i++;
      if (depth === 0) {
        end = i - 1;
        break;
      }
    }
  }
  const body = wikitext.slice(m.index + m[0].length, end);
  const out: Record<string, string> = {};
  for (const part of splitTop(body)) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim().toLowerCase();
    if (k) out[k] = part.slice(eq + 1).trim();
  }
  return out;
}

/** 맨 바깥 | 로만 나눈다. */
function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const two = s.slice(i, i + 2);
    if (two === "[[" || two === "{{") {
      depth++;
      i++;
    } else if (two === "]]" || two === "}}") {
      depth = Math.max(0, depth - 1);
      i++;
    } else if (s[i] === "|" && depth === 0) {
      out.push(s.slice(start, i));
      start = i + 1;
    }
  }
  out.push(s.slice(start));
  return out;
}

const firstLine = (s: string) => s.split(/<br\s*\/?>|\n/i)[0] ?? "";
const unquote = (s: string) => s.replace(/^["“”「『\s]+|["“”」』\s]+$/g, "").trim();

/** 링크·틀에서 이름만. [[ryo (supercell)|ryo]] → ryo, {{Singer|Hatsune Miku (VOCALOID)}} → Hatsune Miku */
function names(field: string): string[] {
  const out: string[] = [];
  const re = /\[\[([^\]|]*)(?:\|([^\]]*))?\]\]|\{\{\s*(?:Singer|Utaite|Producer)\s*\|([^}|]*)(?:\|([^}]*))?\}\}/gi;
  for (const m of field.matchAll(re)) {
    const n = (m[2] ?? m[1] ?? m[4] ?? m[3] ?? "").replace(/\s*\((?:VOCALOID|UTAU|CeVIO|SynthV|Synthesizer V)[^)]*\)\s*$/i, "").trim();
    if (n) out.push(n);
  }
  if (out.length === 0) {
    const plain = cleanWikiText(firstLine(field)).replace(/\([^)]*\)/g, "").trim();
    for (const p of plain.split(/\s*(?:,|、|\band\b|&)\s*/)) if (p.trim()) out.push(p.trim());
  }
  return [...new Set(out)];
}

/** 페이지 제목에서 곡명: 'メルト (Melt)' → 'メルト' */
export function titleFromPageTitle(t: string): string {
  const s = t.replace(/\s*\([^()]*\)\s*$/, "").trim();
  return s === "" ? t.trim() : s;
}

/** 위키 원문 → 가사·곡명·P명·가수. */
export function parseSongPage(wikitext: string, pageTitle: string): FandomSong {
  const info = parseInfobox(wikitext);
  const st = info.songtitle ? unquote(cleanWikiText(firstLine(info.songtitle))) : "";
  const title = st || titleFromPageTitle(pageTitle);
  // producer 칸은 줄마다 역할이 붙는다. 첫 줄의 이름들이 곡을 만든 사람이다.
  const producer = info.producer ? names(firstLine(info.producer)).join("・") : "";
  const singers = info.singer ? names(info.singer) : [];
  return { lyrics: extractJapaneseLyrics(wikitext), title, producer, singers };
}

// ── 클라이언트 ─────────────────────────────

export type FandomClientOptions = { fetch?: FetchLike; baseUrl?: string; userAgent?: string; timeoutMs?: number };

export type FandomClient = {
  /** 제목 앞부분으로 찾는다(로마자 제목·넘겨주기 포함). */
  search(q: string, limit?: number): Promise<FandomSearchItem[]>;
  /** 페이지 원문. 넘겨주기는 최대 3번 따라간다. 없으면 FandomError(404). */
  getPage(titleOrUrl: string): Promise<FandomPage>;
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : "");

export function createFandomClient(opts: FandomClientOptions = {}): FandomClient {
  const doFetch: FetchLike = opts.fetch ?? ((url, init) => fetch(url, init));
  const base = (opts.baseUrl ?? FANDOM_BASE).replace(/\/+$/, "");
  const headers = { Accept: "application/json", "User-Agent": opts.userAgent ?? DEFAULT_UA };
  const timeoutMs = opts.timeoutMs ?? 15_000;

  async function getJson(path: string): Promise<unknown> {
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, { headers, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      throw new FandomError(`Fandom 위키에 연결할 수 없습니다: ${(e as Error).message}`);
    }
    if (res.status === 404) throw new FandomError("위키에 없는 페이지입니다", 404);
    if (!res.ok) throw new FandomError(`Fandom 응답 오류 (${res.status})`, res.status);
    try {
      return await res.json();
    } catch {
      throw new FandomError("Fandom 응답이 JSON이 아닙니다", res.status);
    }
  }

  const encTitle = (t: string) => encodeURIComponent(t.trim().replace(/ /g, "_"));

  return {
    async search(q, limit = 10) {
      const s = q.trim();
      if (s === "") return [];
      const n = Math.min(Math.max(limit, 1), 50);
      const body = await getJson(`/rest.php/v1/search/title?q=${encodeURIComponent(s)}&limit=${n}`);
      if (!isObj(body) || !Array.isArray(body.pages)) throw new FandomError("Fandom 검색 응답 모양이 다릅니다");
      return body.pages.filter(isObj).flatMap((p) => {
        const key = str(p.key);
        const title = str(p.title) || key.replace(/_/g, " ");
        return key ? [{ key, title, url: pageUrl(key, base) }] : [];
      });
    },

    async getPage(titleOrUrl) {
      let title = titleFromInput(titleOrUrl);
      if (title === "") throw new FandomError("제목이 비었습니다", 400);
      const seen = new Set<string>();
      for (let i = 0; i <= 3; i++) {
        seen.add(title);
        const body = await getJson(`/rest.php/v1/page/${encTitle(title)}`);
        if (!isObj(body) || typeof body.source !== "string") throw new FandomError("Fandom 페이지 응답 모양이 다릅니다");
        const redirect = /^\s*#REDIRECT\s*\[\[([^\]|#]+)/i.exec(body.source);
        if (redirect) {
          const next = redirect[1]!.trim();
          if (seen.has(next) || i === 3) throw new FandomError("넘겨주기가 너무 깁니다");
          title = next;
          continue;
        }
        const key = str(body.key) || title.replace(/ /g, "_");
        const lic = isObj(body.license) ? body.license : {};
        return {
          key,
          title: str(body.title) || title,
          source: body.source,
          license: str(lic.title) || "CC-BY-SA",
          licenseUrl: str(lic.url),
          url: pageUrl(key, base),
        };
      }
      throw new FandomError("넘겨주기가 너무 깁니다");
    },
  };
}
