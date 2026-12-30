/** 서재 폴더 API 호출 (docs/06 §4.1, T1·T3). 서버 쪽은 src/server/ext/folders.ts. */

export type FolderNode = {
  path: string;
  name: string;
  /** 이 폴더에 바로 든 글 수 */
  count: number;
  /** 하위 폴더 포함 */
  total: number;
  children: FolderNode[];
};

export type EntryKind = "text" | "folder";

async function call<T>(method: "GET" | "POST", url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let out: T & { error?: string };
  try {
    out = (await res.json()) as T & { error?: string };
  } catch {
    throw new Error(`${res.status} ${url}`);
  }
  if (!res.ok) throw new Error(out.error ?? `${res.status} ${url}`);
  return out;
}

export type LibraryImportResult = {
  mode: "skip" | "overwrite";
  added: number;
  updated: number;
  skipped: number;
  editsImported: number;
  metaImported: number;
  userReadingsAdded: number;
  userReadingsUpdated: number;
};

export const libraryApi = {
  folders: () => call<{ tree: FolderNode; relinked: { from: string; to: string }[] }>("GET", "/api/folders"),
  createFolder: (path: string) => call<{ path: string }>("POST", "/api/folders", { path }),
  /** to는 새 전체 경로(이름 바꾸기 = 같은 부모 안에서 옮기기) */
  move: (kind: EntryKind, from: string, to: string) =>
    call<{ kind: EntryKind; from: string; to: string; records: number }>("POST", "/api/folders/move", { kind, from, to }),
  trash: (kind: EntryKind, path: string) => call<{ kind: EntryKind; path: string; trashed: string }>("POST", "/api/folders/trash", { kind, path }),
  exportUrl: (folder = "") => (folder ? `/api/library/export?folder=${encodeURIComponent(folder)}` : "/api/library/export"),
  importZip: async (file: File, mode: "skip" | "overwrite"): Promise<LibraryImportResult> => {
    const res = await fetch(`/api/library/import?mode=${mode}`, {
      method: "POST",
      headers: { "content-type": "application/zip" },
      body: await file.arrayBuffer(),
    });
    const out = (await res.json()) as LibraryImportResult & { error?: string };
    if (!res.ok) throw new Error(out.error ?? `서재 가져오기 실패: ${res.status}`);
    return out;
  },
};

/** 'a/b/c.txt' → 'a/b', 'c.txt' → '' */
export const parentOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
export const baseOf = (p: string) => p.slice(p.lastIndexOf("/") + 1);
export const joinPath = (dir: string, name: string) => (dir === "" ? name : `${dir}/${name}`);
