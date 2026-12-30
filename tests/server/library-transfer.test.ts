import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.ts";
import { DEFAULT_CONFIG } from "../../src/server/config.ts";
import { createZip, readZip } from "../../src/server/zip.ts";

let dirs: string[] = [];
async function makeTemp() {
  const d = await mkdtemp(join(tmpdir(), "nihongo-transfer-"));
  dirs.push(d);
  return d;
}

afterEach(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
  dirs = [];
});

describe("zip.ts (NFC 정규화 · UTF-8 EFS · OS 잡파일 제외)", () => {
  it("NFD 한글/일본어 경로를 NFC + EFS(0x0800)로 기록하고 OS 잡파일은 제외한다", () => {
    const nfdName = "한글폴더/がっこう.txt".normalize("NFD");
    const nfcName = "한글폴더/がっこう.txt".normalize("NFC");
    expect(nfdName).not.toBe(nfcName);

    const zip = createZip([
      { name: nfdName, data: Buffer.from("本文", "utf8") },
      { name: ".DS_Store", data: Buffer.from("junk") },
      { name: "한글폴더/.DS_Store", data: Buffer.from("junk") },
      { name: "__MACOSX/한글폴더/._がっこう.txt", data: Buffer.from("junk") },
      { name: "Thumbs.db", data: Buffer.from("junk") },
      { name: "desktop.ini", data: Buffer.from("junk") },
    ]);

    // Local File Header의 General Purpose Flag Bit 11 (0x0800) 확인
    expect(zip.readUInt16LE(6) & 0x0800).toBe(0x0800);

    const entries = readZip(zip);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.name).toBe(nfcName);
    expect(entries[0]!.data.toString("utf8")).toBe("本文");
  });
});

describe("서재 Export / Import API (Windows ↔ macOS 양방향, 기록 제외)", () => {
  it("글·읽기 편집·메타·사용자 사전만 내보내고 기록·캐시·.DS_Store는 제외하며 skip/overwrite 가져오기가 동작한다", async () => {
    const srcDir = await makeTemp();
    const dstDir = await makeTemp();
    const srcTexts = join(srcDir, "texts");
    const srcData = join(srcDir, "data");
    const dstTexts = join(dstDir, "texts");
    const dstData = join(dstDir, "data");

    // 원본 서재 준비 (한글 폴더 + .DS_Store + 기록 + 캐시 + 편집 + 메타 + 사용자 사전)
    const folder = join(srcTexts, "보컬로이드");
    await mkdir(folder, { recursive: true });
    const songContent = "# 試験の歌\n今日は良い天気です。\n";
    await writeFile(join(folder, "試験.txt"), songContent, "utf8");
    await writeFile(join(folder, ".DS_Store"), "mac junk", "utf8");

    const sha1 = createHash("sha1").update(Buffer.from(songContent, "utf8")).digest("hex");
    await mkdir(join(srcData, "readings"), { recursive: true });
    await mkdir(join(srcData, "meta"), { recursive: true });
    await writeFile(
      join(srcData, "readings", `${sha1}.edits.json`),
      JSON.stringify({ version: 1, readingKey: "k", edits: [{ line: 0, start: 0, end: 1, reading: "こんにち" }] }),
    );
    await writeFile(join(srcData, "readings", `${sha1}.json`), JSON.stringify({ version: 3, cache: true }));
    await writeFile(
      join(srcData, "meta", `${sha1}.json`),
      JSON.stringify({ version: 1, sha1, textId: "보컬로이드/試験.txt", source: "vocadb", vocadbSongId: 123 }),
    );
    await writeFile(join(srcData, "user-readings.json"), JSON.stringify({ 明日: "あす" }));
    await writeFile(join(srcData, "results.jsonl"), '{"text":"보컬로이드/試験.txt"}\n');

    const srcApp = createApp({ ...DEFAULT_CONFIG, textsDir: srcTexts, dataDir: srcData });
    const expRes = await srcApp.request("/api/library/export");
    expect(expRes.status).toBe(200);
    expect(expRes.headers.get("content-type")).toBe("application/zip");
    const zipBuf = Buffer.from(await expRes.arrayBuffer());

    const names = readZip(zipBuf).map((e) => e.name);
    expect(names).toContain("manifest.json");
    expect(names).toContain("texts/보컬로이드/試験.txt");
    expect(names).toContain(`edits/${sha1}.edits.json`);
    expect(names).toContain(`meta/${sha1}.json`);
    expect(names).toContain("user-readings.json");
    // 기록·자동 캐시·.DS_Store는 없어야 한다
    expect(names.some((n) => n.includes("results.jsonl") || n.includes(".DS_Store") || n.endsWith(`${sha1}.json`) && n.startsWith("readings/"))).toBe(false);

    // 대상 서재로 가져오기 (skip)
    const dstApp = createApp({ ...DEFAULT_CONFIG, textsDir: dstTexts, dataDir: dstData });
    const imp1 = await dstApp.request("/api/library/import?mode=skip", {
      method: "POST",
      headers: { "content-type": "application/zip" },
      body: new Uint8Array(zipBuf),
    });
    expect(imp1.status).toBe(200);
    expect(await imp1.json()).toMatchObject({
      mode: "skip",
      added: 1,
      updated: 0,
      skipped: 0,
      editsImported: 1,
      metaImported: 1,
      userReadingsAdded: 1,
    });
    expect(await readFile(join(dstTexts, "보컬로이드", "試験.txt"), "utf8")).toBe(songContent);
    expect(JSON.parse(await readFile(join(dstData, "user-readings.json"), "utf8"))).toEqual({ 明日: "あす" });

    // 대상 서재에서 글을 수정한 뒤 skip으로 다시 가져오면 건너뛰고, overwrite로 가져오면 덮어쓴다
    await writeFile(join(dstTexts, "보컬로이드", "試験.txt"), "# 試験の歌\nローカル変更\n", "utf8");
    const impSkip = await dstApp.request("/api/library/import?mode=skip", {
      method: "POST",
      headers: { "content-type": "application/zip" },
      body: new Uint8Array(zipBuf),
    });
    expect(await impSkip.json()).toMatchObject({ added: 0, updated: 0, skipped: 1 });
    expect(await readFile(join(dstTexts, "보컬로이드", "試験.txt"), "utf8")).toContain("ローカル変更");

    const impOver = await dstApp.request("/api/library/import?mode=overwrite", {
      method: "POST",
      headers: { "content-type": "application/zip" },
      body: new Uint8Array(zipBuf),
    });
    expect(await impOver.json()).toMatchObject({ added: 0, updated: 1, skipped: 0 });
    expect(await readFile(join(dstTexts, "보컬로이드", "試験.txt"), "utf8")).toBe(songContent);

    // 경로 탈출 ZIP은 400으로 거부
    const evilZip = createZip([{ name: "texts/../evil.txt", data: Buffer.from("bad") }]);
    const badRes = await dstApp.request("/api/library/import?mode=skip", {
      method: "POST",
      headers: { "content-type": "application/zip" },
      body: new Uint8Array(evilZip),
    });
    expect(badRes.status).toBe(400);
  });
});
