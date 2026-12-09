/**
 * 사전 자료 가져오기 도구 (docs/06 §6.3, §10 T9; docs/05 §2.4).
 *
 *   npm run import:dict -- --download all --kanji "일본상용한자 2136자 Ver 2.01 20200729.zip"
 *   npm run import:dict -- --ja <jawiki.jsonl> --ko <kowiki.jsonl> --jmdict <jmdict-eng-common.json[.zip|.tgz]>
 *
 * 결과: <dataDir>/dict/dict.sqlite. dataDir은 설정 파일(~/.config/nihongo/config.json)의 값, --data-dir로 바꾼다.
 * 내려받은 파일은 --download-dir(기본: OS 임시 폴더/nihongo-dict)에 두고, 이미 있으면 다시 받지 않는다(--refresh로 다시).
 */
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { loadConfig, resolvedPaths } from "../src/server/config.ts";
import { type ImportFiles, dictPath, importDict } from "../src/server/dict/index.ts";
import { type DownloadKey, DOWNLOAD_KEYS, defaultDownloadDir, downloadSources } from "../src/server/dict/install.ts";

const HELP = `사용법: npm run import:dict -- [옵션]
  --ja <파일>          일본어 위키낱말사전 kaikki JSONL (일일)
  --ko <파일>          한국어 위키낱말사전 kaikki JSONL (일한)
  --jmdict <파일>      jmdict-simplified jmdict-eng-common (.json / .json.zip / .json.tgz)
  --kanji <파일>       일본상용한자 2136자 zip 또는 xlsx
  --download <목록>    내려받아 가져온다: all 또는 ja,ko,jmdict
  --download-dir <폴더> 내려받을 곳 (기본: ${defaultDownloadDir()})
  --refresh            이미 받은 파일도 다시 받는다
  --if-missing         사전 파일이 이미 있으면 아무것도 하지 않는다 (설치 프로그램용)
  --cleanup            가져온 뒤 내려받은 파일을 지운다
  --data-dir <폴더>    결과를 둘 dataDir (기본: 설정 파일의 dataDir)
출처: Wiktionary(CC BY-SA 4.0, kaikki.org), JMdict(EDRDG, CC BY-SA 4.0)`;

async function main() {
  const { values } = parseArgs({
    options: {
      ja: { type: "string" }, ko: { type: "string" }, jmdict: { type: "string" }, kanji: { type: "string" },
      download: { type: "string" }, "download-dir": { type: "string" }, refresh: { type: "boolean" },
      "data-dir": { type: "string" }, help: { type: "boolean", short: "h" },
      "if-missing": { type: "boolean" }, cleanup: { type: "boolean" },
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
  const dataDir = values["data-dir"] ? resolve(values["data-dir"]) : resolvedPaths(await loadConfig()).dataDir;
  if (values["if-missing"] && existsSync(dictPath(dataDir))) {
    console.log(`사전이 이미 있습니다: ${dictPath(dataDir)}`);
    return;
  }
  const dlDir = resolve(values["download-dir"] ?? defaultDownloadDir());
  if (want.size) {
    let last = "";
    const got = await downloadSources([...want].filter((k): k is DownloadKey => (DOWNLOAD_KEYS as readonly string[]).includes(k) && !files[k as DownloadKey]), dlDir, {
      refresh: values.refresh ?? false,
      log: (m) => console.log(m),
      // 10%마다 한 줄
      onProgress: (p) => {
        if (p.total < 20 * 1048576) return; // 작은 파일은 금방 끝난다
        const mark = `${p.key}:${Math.floor((p.received / p.total) * 10)}`;
        if (mark !== last && p.received < p.total) console.log(`  ${p.label} ${Math.floor((p.received / p.total) * 100)}% (${Math.round(p.total / 1048576)}MB)`);
        last = mark;
      },
    });
    Object.assign(files, got);
  }

  console.log(`가져오기 → ${join(dataDir, "dict", "dict.sqlite")}`);
  const t0 = Date.now();
  await importDict(dataDir, files, (m) => console.log(m));
  if (values.cleanup && want.size) await rm(dlDir, { recursive: true, force: true });
  console.log(`끝 (${((Date.now() - t0) / 1000).toFixed(1)}초)`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
