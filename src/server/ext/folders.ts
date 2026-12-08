/**
 * 서재 폴더 API (docs/06 §4.1, §10 T1·T2).
 * - GET  /api/folders                 → { tree: FolderNode, relinked: {from,to}[] } (읽기 전에 Finder 이동 기록을 잇는다)
 * - POST /api/folders        {path}   → 201 { path }  새 폴더(부모가 있어야 함)
 * - POST /api/folders/move   {kind, from, to} → { kind, from, to, records }  옮기기·이름 바꾸기
 * - POST /api/folders/trash  {kind, path}     → { kind, path, trashed }       휴지통(dataDir/trash/)
 * - POST /api/folders/relink                  → { relinked }  기록 잇기만
 * kind는 "text"(글 id) 또는 "folder"(폴더 경로, ""는 맨 위). 이미 있으면 409.
 */
import type { Context } from "hono";
import { FolderConflictError, type EntryKind, createFolder, moveEntry, relinkRecords, trashEntry } from "../folders.ts";
import { type FolderNode, listFolders } from "../library.ts";
import { ValidationError } from "../store.ts";
import type { Register } from "./context.ts";

async function body(c: Context): Promise<Record<string, unknown>> {
  let b: unknown;
  try {
    b = await c.req.json();
  } catch {
    throw new ValidationError("JSON이 아닙니다");
  }
  if (typeof b !== "object" || b === null || Array.isArray(b)) throw new ValidationError("객체가 아닙니다");
  return b as Record<string, unknown>;
}

function str(b: Record<string, unknown>, k: string): string {
  const v = b[k];
  if (typeof v !== "string") throw new ValidationError(`${k}가 문자열이 아닙니다`);
  return v;
}

function kindOf(b: Record<string, unknown>): EntryKind {
  if (b.kind !== "text" && b.kind !== "folder") throw new ValidationError("kind는 text 또는 folder입니다");
  return b.kind;
}

/** 충돌만 여기서 409로 바꾸고, 나머지(경로 400·없음 404)는 app.onError에 맡긴다. */
async function conflict409(c: Context, fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof FolderConflictError) return c.json({ error: e.message }, 409);
    throw e;
  }
}

const EMPTY: FolderNode = { path: "", name: "", count: 0, total: 0, children: [] };

export const register: Register = (app, ctx) => {
  app.get("/api/folders", async (c) => {
    const { textsDir, dataDir } = ctx.paths();
    const relinked = await relinkRecords(textsDir, dataDir);
    let tree: FolderNode;
    try {
      tree = await listFolders(textsDir);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return c.json({ tree: EMPTY, relinked });
      throw e;
    }
    return c.json({ tree, relinked });
  });

  app.post("/api/folders", (c) =>
    conflict409(c, async () => {
      const path = str(await body(c), "path");
      await createFolder(ctx.paths().textsDir, path);
      return c.json({ path }, 201);
    }),
  );

  app.post("/api/folders/move", (c) =>
    conflict409(c, async () => {
      const b = await body(c);
      const { textsDir, dataDir } = ctx.paths();
      return c.json(await moveEntry(textsDir, dataDir, kindOf(b), str(b, "from"), str(b, "to")));
    }),
  );

  app.post("/api/folders/trash", (c) =>
    conflict409(c, async () => {
      const b = await body(c);
      const { textsDir, dataDir } = ctx.paths();
      return c.json(await trashEntry(textsDir, dataDir, kindOf(b), str(b, "path")));
    }),
  );

  app.post("/api/folders/relink", async (c) => {
    const { textsDir, dataDir } = ctx.paths();
    return c.json({ relinked: await relinkRecords(textsDir, dataDir) });
  });
};
