/**
 * 사전 자료 가져오기 도구 (docs/06 §6.3, §10 T9; docs/05 §2.4).
 *
 *   npm run import:dict -- --download all --kanji "일본상용한자 2136자 Ver 2.01 20200729.zip"
 *   npm run import:dict -- --ja <jawiki.jsonl> --ko <kowiki.jsonl> --jmdict <jmdict-eng-common.json[.zip|.tgz]>
 *
 * 결과: <dataDir>/dict/dict.sqlite. dataDir은 설정 파일(~/.config/nihongo/config.json)의 값, --data-dir로 바꾼다.
 * 내려받은 파일은 --download-dir(기본: OS 임시 폴더/nihongo-dict)에 두고, 이미 있으면 다시 받지 않는다(--refresh로 다시).
 */
import { createWriteStream, existsSync, mkdirSync } from "node:fs";
import { rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parseArgs } from "node:util";
import { loadConfig, resolvedPaths } from "../src/server/config.ts";
import { type ImportFiles, importDict } from "../src/server/dict/importer.ts";

const URLS = {
  ja: "https://kaikki.org/jawiktionary/%E6%97%A5%E6%9C%AC%E8%AA%9E/kaikki.org-dictionary-%E6%97%A5%E6%9C%AC%E8%AA%9E.jsonl",
  ko: "https://kaikki.org/kowiktionary/%EC%9D%BC%EB%B3%B8%EC%96%B4/kaikki.org-dictionary-%EC%9D%BC%EB%B3%B8%EC%96%B4.jsonl",
  jmdictRelease: "https://api.github.com/repos/scriptin/jmdict-simplified/releases/latest",
};

const HELP = `사용법: npm run import:dict -- [옵션]
  --ja <파일>          일본어 위키낱말사전 kaikki JSONL (일일)
  --ko <파일>          한국어 위키낱말사전 kaikki JSONL (일한)
  --jmdict <파일>      jmdict-simplified jmdict-eng-common (.json / .json.zip / .json.tgz)
  --kanji <파일>       일본상용한자 2136자 zip 또는 xlsx
  --download <목록>    내려받아 가져온다: all 또는 ja,ko,jmdict
  --download-dir <폴더> 내려받을 곳 (기본: ${join(tmpdir(), "nihongo-dict")})
  --refresh            이미 받은 파일도 다시 받는다
  --data-dir <폴더>    결과를 둘 dataDir (기본: 설정 파일의 dataDir)
출처: Wiktionary(CC BY-SA 4.0, kaikki.org), JMdict(EDRDG, CC BY-SA 4.0)`;

async function download(url: string, file: string, refresh: boolean): Promise<string> {
  if (existsSync(file) && !refresh) {
    console.log(`이미 있음: ${file}`);
    return file;
  }
  console.log(`내려받는 중: ${url}`);
  const res = await fetch(url, { headers: { "user-agent": "nihongo-import-dict" } });
  if (!res.ok || !res.body) throw new Error(`내려받기 실패 ${res.status}: ${url}`);
  const part = `${file}.part`;
  await pipeline(Readable.fromWeb(res.body as import("node:stream/web").ReadableStream), createWriteStream(part));
  await rename(part, file);
  return file;
}

async function jmdictUrl(): Promise<{ url: string; name: string }> {
  const res = await fetch(URLS.jmdictRelease, { headers: { accept: "application/vnd.github+json", "user-agent": "nihongo-import-dict" } });
  if (!res.ok) throw new Error(`JMdict 릴리스 조회 실패 ${res.status}`);
  const rel = (await res.json()) as { assets: { name: string; browser_download_url: string }[] };
  const a = rel.assets.find((x) => /^jmdict-eng-common-.*\.json\.zip$/.test(x.name));
  if (!a) throw new Error("JMdict 릴리스에 jmdict-eng-common .json.zip 이 없습니다");
  return { url: a.browser_download_url, name: a.name };
}

async function main() {
  const { values } = parseArgs({
    options: {
      ja: { type: "string" }, ko: { type: "string" }, jmdict: { type: "string" }, kanji: { type: "string" },
      download: { type: "string" }, "download-dir": { type: "string" }, refresh: { type: "boolean" },
      "data-dir": { type: "string" }, help: { type: "boolean", short: "h" },
    },
  });
  const files: ImportFiles = {};
  for (const k of ["ja", "ko", "jmdict", "kanji"] as const) if (values[k]) files[k] = resolve(values[k]);

  const want = new Set((values.download ?? "").split(",").map((s) => s.trim()).filter(Boolean));
  if (want.has("all")) ["ja", "ko", "jmdict"].forEach((k) => want.add(k));
  if (values.help || (Object.keys(files).length === 0 && want.size === 0)) {
    console.log(HELP);
    return;
  }
  const dlDir = resolve(values["download-dir"] ?? join(tmpdir(), "nihongo-dict"));
  const refresh = values.refresh ?? false;
  if (want.size) mkdirSync(dlDir, { recursive: true });
  if (want.has("ja") && !files.ja) files.ja = await download(URLS.ja, join(dlDir, "kaikki-jawiktionary-ja.jsonl"), refresh);
  if (want.has("ko") && !files.ko) files.ko = await download(URLS.ko, join(dlDir, "kaikki-kowiktionary-ja.jsonl"), refresh);
  if (want.has("jmdict") && !files.jmdict) {
    const { url, name } = await jmdictUrl();
    files.jmdict = await download(url, join(dlDir, decodeURIComponent(name)), refresh);
  }

  const dataDir = values["data-dir"] ? resolve(values["data-dir"]) : resolvedPaths(await loadConfig()).dataDir;
  console.log(`가져오기 → ${join(dataDir, "dict", "dict.sqlite")}`);
  const t0 = Date.now();
  await importDict(dataDir, files, (m) => console.log(m));
  console.log(`끝 (${((Date.now() - t0) / 1000).toFixed(1)}초)`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
