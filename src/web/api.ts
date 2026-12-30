/** 서버 API 호출 (docs/03 §6). */
import type { Line, Segment } from "../core/text.ts";

export type ClientConfig = {
  version: string;
  inputMode: "romaji" | "ime";
  linesPerPage: number;
  gaugeMaxKpm: number;
  testSeconds: number;
  enterOnly: boolean;
  autoAdvance: boolean;
  resultPerPage: boolean;
  punctMap: Record<string, string>;
  textsDir: string;
  textsDirRaw: string;
  dataDir: string;
};

export type ConfigPatch = Partial<
  Pick<ClientConfig, "inputMode" | "linesPerPage" | "gaugeMaxKpm" | "testSeconds" | "enterOnly" | "autoAdvance" | "resultPerPage" | "punctMap">
> & { textsDir?: string };

export type TextEntry = {
  id: string;
  title: string;
  group: string;
  chars: number;
  lines: number;
  sha1?: string;
  encoding?: string;
  error?: string;
  plays?: number;
  best?: { kpm: number; accuracy: number; ts: string };
  lastPlayed?: string;
  resumeLine?: number;
  resumeSeg?: number;
};

export type ResultRecord = {
  ts: string;
  text: string;
  text_sha1: string;
  mode: "free" | "test";
  input: "romaji" | "ime";
  from_line: number;
  next_line: number;
  next_seg: number;
  completed: boolean;
  elapsed_ms: number;
  kpm: number;
  cpm: number;
  accuracy: number;
  lines_done: number;
  typos: Record<string, number>;
};
export type TextBody = { id: string; title: string; sha1: string; lines: Line[] };
export type TextRaw = { id: string; title: string; sha1: string; raw: string };
export type PreviewLine =
  | { kind: "blank" }
  | { kind: "title"; title: string }
  | { kind: "line"; segments: Segment[] };

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const body = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `${res.status} ${url}`);
  return body;
}

export const api = {
  config: () => getJson<ClientConfig>("/api/config"),
  texts: () => getJson<TextEntry[]>("/api/texts"),
  text: (id: string) => getJson<TextBody>(`/api/texts/${encodeURIComponent(id)}`),
  textRaw: (id: string) => getJson<TextRaw>(`/api/text-raw?id=${encodeURIComponent(id)}`),
  previewReadings: async (text: string): Promise<{ lines: PreviewLine[] }> => {
    const res = await fetch("/api/preview-readings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
    });
    const out = (await res.json()) as { lines: PreviewLine[]; error?: string };
    if (!res.ok) throw new Error(out.error ?? `미리보기 실패: ${res.status}`);
    return out;
  },
  putTextRaw: async (id: string, body: { sha1: string; raw: string }): Promise<TextBody & { raw: string }> => {
    const res = await fetch(`/api/text-raw?id=${encodeURIComponent(id)}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const out = (await res.json()) as TextBody & { raw: string; error?: string };
    if (!res.ok) throw new Error(out.error ?? `원문 저장 실패: ${res.status}`);
    return out;
  },
  createTextRaw: async (body: { folder?: string; name?: string; title?: string; raw: string }): Promise<TextBody & { raw: string }> => {
    const res = await fetch("/api/text-raw", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const out = (await res.json()) as TextBody & { raw: string; error?: string };
    if (!res.ok) throw new Error(out.error ?? `새 글 저장 실패: ${res.status}`);
    return out;
  },
  putReading: async (
    id: string,
    body: { sha1: string; line: number; start: number; end: number; reading: string | null },
  ): Promise<TextBody> => {
    const res = await fetch(`/api/texts/${encodeURIComponent(id)}/reading`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const out = (await res.json()) as TextBody & { error?: string };
    if (!res.ok) throw new Error(out.error ?? `읽기 저장 실패: ${res.status}`);
    return out;
  },
  putConfig: async (patch: ConfigPatch) => {
    const res = await fetch("/api/config", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(patch),
    });
    const body = (await res.json()) as { error?: string };
    if (!res.ok) throw new Error(body.error ?? `설정 저장 실패: ${res.status}`);
  },
  postResult: async (r: ResultRecord) => {
    const res = await fetch("/api/results", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(r),
    });
    if (!res.ok) throw new Error(`기록 저장 실패: ${res.status}`);
  },
};
