/**
 * 사전 자료 내려받기 + 가져오기. 세 곳이 같이 쓴다:
 *   - tools/import-dict.ts (npm run import:dict, Windows 설치.cmd)
 *   - 앱 안의 "사전 내려받기" 버튼 (POST /api/dict/install, src/server/ext/dict.ts)
 *
 * 받는 것: 일본어·한국어 위키낱말사전(kaikki.org JSONL), JMdict(jmdict-simplified 릴리스).
 * 풀면 약 210MB지만 압축해서 오므로 전송은 약 30MB이고, 만들어지는 dict.sqlite는 약 70MB다.
 * 상용한자 표는 배포 허락이 없는 개인 자료라 여기서 받지 않는다(docs/05 §2.1).
 */
import { createWriteStream, existsSync, mkdirSync } from "node:fs";
import { rename, rm } from "node:fs/promises";
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { type ImportFiles, importDict } from "./importer.ts";

// Node는 IPv6·IPv4 주소를 번갈아 시도하는데 기본 시도 시간이 250ms라, IPv6가 막힌 망에서
// 응답이 느린 서버(kaikki.org)에 닿기 전에 ETIMEDOUT으로 끝난다. 넉넉히 늘린다.
setDefaultAutoSelectFamilyAttemptTimeout(5000);

export const DICT_URLS = {
  ja: "https://kaikki.org/jawiktionary/%E6%97%A5%E6%9C%AC%E8%AA%9E/kaikki.org-dictionary-%E6%97%A5%E6%9C%AC%E8%AA%9E.jsonl",
  ko: "https://kaikki.org/kowiktionary/%EC%9D%BC%EB%B3%B8%EC%96%B4/kaikki.org-dictionary-%EC%9D%BC%EB%B3%B8%EC%96%B4.jsonl",
  jmdictRelease: "https://api.github.com/repos/scriptin/jmdict-simplified/releases/latest",
};

export type DownloadKey = "ja" | "ko" | "jmdict";
export const DOWNLOAD_KEYS: readonly DownloadKey[] = ["ja", "ko", "jmdict"];
const LABEL: Record<DownloadKey, string> = { ja: "일일 사전", ko: "일한 사전", jmdict: "일영 사전(JMdict)" };

/** 내려받은 원본을 두는 곳. NIHONGO_DICT_TMP로 바꾼다(테스트) */
export const defaultDownloadDir = () => process.env.NIHONGO_DICT_TMP ?? join(tmpdir(), "nihongo-dict");

export type Progress = { key: DownloadKey; label: string; received: number; total: number };
export type FetchLike = (url: string, init?: { headers?: Record<string, string> }) => Promise<Response>;

const UA = { "user-agent": "nihongo-import-dict" };

/** 파일 하나를 받는다. 이미 있으면 다시 받지 않는다(refresh로 다시). 받는 동안은 .part에 쓴다 */
export async function download(
  url: string,
  file: string,
  opts: { refresh?: boolean; fetch?: FetchLike; log?: (m: string) => void; onBytes?: (received: number, total: number) => void } = {},
): Promise<string> {
  const log = opts.log ?? (() => {});
  if (existsSync(file) && !opts.refresh) {
    log(`이미 있음: ${file}`);
    return file;
  }
  log(`내려받는 중: ${url}`);
  const res = await (opts.fetch ?? fetch)(url, { headers: UA });
  if (!res.ok || !res.body) throw new Error(`내려받기 실패 ${res.status}: ${url}`);
  // 압축해서 보내면(content-encoding) content-length는 압축된 크기라 받은 바이트와 맞지 않는다. 그때는 전체 크기를 모르는 것으로 둔다
  const total = res.headers.get("content-encoding") ? 0 : Number(res.headers.get("content-length") ?? 0);
  let received = 0;
  const count = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      received += chunk.length;
      opts.onBytes?.(received, total);
      cb(null, chunk);
    },
  });
  const part = `${file}.part`;
  await pipeline(Readable.fromWeb(res.body as import("node:stream/web").ReadableStream), count, createWriteStream(part));
  await rename(part, file);
  return file;
}

async function jmdictAsset(fetchFn: FetchLike): Promise<{ url: string; name: string }> {
  const res = await fetchFn(DICT_URLS.jmdictRelease, { headers: { accept: "application/vnd.github+json", ...UA } });
  if (!res.ok) throw new Error(`JMdict 릴리스 조회 실패 ${res.status}`);
  const rel = (await res.json()) as { assets: { name: string; browser_download_url: string }[] };
  const a = rel.assets.find((x) => /^jmdict-eng-common-.*\.json\.zip$/.test(x.name));
  if (!a) throw new Error("JMdict 릴리스에 jmdict-eng-common .json.zip 이 없습니다");
  return { url: a.browser_download_url, name: a.name };
}

/** 고른 자료를 dir에 받고 파일 경로를 돌려준다 */
export async function downloadSources(
  want: Iterable<DownloadKey>,
  dir: string,
  opts: { refresh?: boolean; fetch?: FetchLike; log?: (m: string) => void; onProgress?: (p: Progress) => void } = {},
): Promise<ImportFiles> {
  const fetchFn = opts.fetch ?? fetch;
  mkdirSync(dir, { recursive: true });
  const files: ImportFiles = {};
  for (const key of DOWNLOAD_KEYS) {
    if (![...want].includes(key)) continue;
    const base = { refresh: opts.refresh, fetch: fetchFn, log: opts.log };
    const onBytes = (received: number, total: number) => opts.onProgress?.({ key, label: LABEL[key], received, total });
    if (key === "jmdict") {
      const { url, name } = await jmdictAsset(fetchFn);
      files.jmdict = await download(url, join(dir, decodeURIComponent(name)), { ...base, onBytes });
    } else {
      files[key] = await download(DICT_URLS[key], join(dir, `kaikki-${key === "ja" ? "jawiktionary" : "kowiktionary"}-ja.jsonl`), { ...base, onBytes });
    }
  }
  return files;
}

export type InstallState = {
  state: "idle" | "running" | "done" | "error";
  /** 지금 하는 일(사람이 읽는 문장) */
  step: string;
  /** 받는 중인 파일의 진행(바이트). total이 0이면 크기를 모른다 */
  received: number;
  total: number;
  error?: string;
};

export type Installer = {
  status(): InstallState;
  /** 시작한다. 이미 돌고 있으면 그대로 둔다. 끝나기를 기다리려면 돌려준 Promise를 기다린다 */
  start(dataDir: string): Promise<void>;
};

/** 앱 안 설치: 한 번에 하나만 돈다. 받은 원본(약 210MB)은 가져온 뒤 지운다 */
export function createInstaller(deps: { fetch?: FetchLike; downloadDir?: string } = {}): Installer {
  let st: InstallState = { state: "idle", step: "", received: 0, total: 0 };
  let running: Promise<void> | null = null;

  async function run(dataDir: string) {
    const dir = deps.downloadDir ?? defaultDownloadDir();
    try {
      const files = await downloadSources(DOWNLOAD_KEYS, dir, {
        fetch: deps.fetch,
        onProgress: (p) => {
          st = { state: "running", step: `${p.label} 받는 중`, received: p.received, total: p.total };
        },
      });
      st = { state: "running", step: "사전에 넣는 중", received: 0, total: 0 };
      await importDict(dataDir, files, (m) => {
        const src = /^(jawiki|kowiki|jmdict): .*읽는 중$/.exec(m)?.[1];
        if (src) st = { ...st, step: `사전에 넣는 중: ${src === "jawiki" ? "일일" : src === "kowiki" ? "일한" : "일영"}` };
      });
      await rm(dir, { recursive: true, force: true });
      st = { state: "done", step: "설치했습니다", received: 0, total: 0 };
    } catch (e) {
      const cause = (e as { cause?: { code?: string } }).cause?.code;
      const msg = e instanceof Error ? e.message : String(e);
      st = { state: "error", step: "", received: 0, total: 0, error: cause ? `${msg} (${cause}). 인터넷 연결을 확인하세요` : msg };
    } finally {
      running = null;
    }
  }

  return {
    status: () => st,
    start(dataDir: string) {
      if (!running) {
        st = { state: "running", step: "준비 중", received: 0, total: 0 };
        running = run(dataDir);
      }
      return running;
    },
  };
}
