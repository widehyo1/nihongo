import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { decodeText, readText, resolveTextPath, scanTexts } from "../../src/server/library.ts";

const ROOT = fileURLToPath(new URL("../fixtures/texts", import.meta.url));

describe("decodeText", () => {
  it("UTF-8(BOM 포함), UTF-16(BOM), Shift_JIS를 판별한다", () => {
    expect(decodeText(Buffer.from("﻿あ", "utf8"))).toEqual({ text: "あ", encoding: "utf-8" });
    expect(decodeText(Buffer.from([0xff, 0xfe, 0x42, 0x30]))).toEqual({ text: "あ", encoding: "utf-16le" });
    expect(decodeText(Buffer.from([0x82, 0xa0]))).toEqual({ text: "あ", encoding: "shift_jis" });
  });
  it("어느 것으로도 안 읽히면 오류", () => {
    expect(() => decodeText(Buffer.from([0xff, 0x41, 0x80]))).toThrow(/인코딩/);
  });
});

describe("scanTexts", () => {
  it("txt만 모으고 .reading.txt와 디렉터리 밖을 가리키는 링크는 뺀다", async () => {
    const list = await scanTexts(ROOT);
    const ids = list.map((t) => t.id).sort();
    expect(ids).toEqual(["sub/シフトJIS.txt", "utf16.txt", "壊れ.txt", "天気.txt", "読み付き.txt", "長い段落.txt"].sort());
  });

  it("제목은 # 제목 또는 파일 이름, 묶음은 하위 폴더, 글자 수는 표시 글자 수", async () => {
    const list = await scanTexts(ROOT);
    const byId = new Map(list.map((t) => [t.id, t]));
    expect(byId.get("天気.txt")).toMatchObject({ title: "今日の天気", group: "", chars: 10 + 12 });
    expect(byId.get("sub/シフトJIS.txt")).toMatchObject({ title: "シフトJIS", group: "sub", encoding: "shift_jis" });
    expect(byId.get("壊れ.txt")?.error).toMatch(/인코딩/);
  });
});

describe("resolveTextPath", () => {
  it("디렉터리 밖, 절대 경로, txt가 아닌 경로, 밖을 가리키는 링크는 거부한다", async () => {
    for (const id of ["../secret.txt", "/etc/passwd", "sub/../../secret.txt", "天気.md", "link.txt"]) {
      await expect(resolveTextPath(ROOT, id)).rejects.toThrow();
    }
  });
  it("정상 경로는 실제 경로를 돌려준다", async () => {
    await expect(resolveTextPath(ROOT, "sub/シフトJIS.txt")).resolves.toMatch(/シフトJIS\.txt$/);
  });
});

describe("readText", () => {
  it("본문과 읽기 파일 내용, sha1을 돌려준다", async () => {
    const t = await readText(ROOT, "読み付き.txt");
    expect(t.doc.lines).toHaveLength(1);
    expect(t.readingLines).toEqual(["とりだすはこ"]);
    expect(t.sha1).toMatch(/^[0-9a-f]{40}$/);
  });
});
