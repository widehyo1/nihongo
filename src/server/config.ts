/**
 * 설정 파일 (docs/03 §4). 기본 위치 ~/.config/nihongo/config.json, 환경 변수 NIHONGO_CONFIG로 바꿀 수 있다.
 * 파일이 없으면 기본값으로 만든다.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DEFAULT_PUNCT } from "../core/romaji.ts";

export type Config = {
  textsDir: string;
  dataDir: string;
  port: number;
  inputMode: "romaji" | "ime";
  linesPerPage: number;
  gaugeMaxKpm: number;
  testSeconds: number;
  enterOnly: boolean;
  autoAdvance: boolean;
  resultPerPage: boolean;
  punctMap: Record<string, string>;
};

export const DEFAULT_CONFIG: Config = {
  textsDir: "~/nihongo-texts",
  dataDir: "~/.local/share/nihongo",
  port: 4649,
  inputMode: "romaji",
  linesPerPage: 5,
  gaugeMaxKpm: 800,
  testSeconds: 300,
  enterOnly: true,
  autoAdvance: false,
  resultPerPage: false,
  punctMap: { ...DEFAULT_PUNCT },
};

export function expandHome(p: string): string {
  return p === "~" || p.startsWith("~/") ? join(homedir(), p.slice(1)) : p;
}

export function configPath(): string {
  return resolve(expandHome(process.env.NIHONGO_CONFIG ?? "~/.config/nihongo/config.json"));
}

export async function loadConfig(path = configPath()): Promise<Config> {
  let raw: string | null = null;
  try {
    raw = await readFile(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  if (raw === null) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, JSON.stringify(DEFAULT_CONFIG, null, 2) + "\n");
    return { ...DEFAULT_CONFIG };
  }
  // Windows 메모장 등이 붙이는 BOM은 떼고 읽는다
  const parsed = JSON.parse(raw.replace(/^\uFEFF/, "")) as Partial<Config>;
  // punctMap은 파일에 있으면 그대로 쓴다(설정 화면에서 지운 키가 기본값으로 되살아나지 않게).
  return { ...DEFAULT_CONFIG, ...parsed, punctMap: parsed.punctMap ?? { ...DEFAULT_CONFIG.punctMap } };
}

/** 경로 값의 ~를 펼친 설정. */
export function resolvedPaths(c: Config): { textsDir: string; dataDir: string } {
  return { textsDir: resolve(expandHome(c.textsDir)), dataDir: resolve(expandHome(c.dataDir)) };
}

export class ConfigError extends Error {}

/** 화면에서 바꿀 수 있는 항목. dataDir과 port는 서버를 다시 띄워야 하므로 제외한다. */
export const EDITABLE_KEYS = [
  "textsDir", "inputMode", "linesPerPage", "gaugeMaxKpm", "testSeconds",
  "enterOnly", "autoAdvance", "resultPerPage", "punctMap",
] as const;

const int = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;

/** 부분 설정을 검증한다. 모르는 키나 범위를 벗어난 값은 ConfigError. */
export function validatePatch(patch: unknown): Partial<Config> {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch)) throw new ConfigError("설정이 객체가 아닙니다");
  const out: Partial<Config> = {};
  for (const [k, v] of Object.entries(patch)) {
    switch (k) {
      case "textsDir":
        if (typeof v !== "string" || v.trim() === "") throw new ConfigError("textsDir가 비었습니다");
        out.textsDir = v.trim();
        break;
      case "inputMode":
        if (v !== "romaji" && v !== "ime") throw new ConfigError("inputMode는 romaji 또는 ime");
        out.inputMode = v;
        break;
      case "linesPerPage":
        if (!int(v, 1, 20)) throw new ConfigError("linesPerPage는 1~20 정수");
        out.linesPerPage = v as number;
        break;
      case "gaugeMaxKpm":
        if (!int(v, 100, 3000)) throw new ConfigError("gaugeMaxKpm은 100~3000 정수");
        out.gaugeMaxKpm = v as number;
        break;
      case "testSeconds":
        if (!int(v, 30, 3600)) throw new ConfigError("testSeconds는 30~3600 정수");
        out.testSeconds = v as number;
        break;
      case "enterOnly":
      case "autoAdvance":
      case "resultPerPage":
        if (typeof v !== "boolean") throw new ConfigError(`${k}는 참/거짓`);
        out[k] = v;
        break;
      case "punctMap": {
        if (typeof v !== "object" || v === null || Array.isArray(v)) throw new ConfigError("punctMap이 객체가 아닙니다");
        const m: Record<string, string> = {};
        for (const [key, val] of Object.entries(v)) {
          // 영문자·숫자·공백은 로마자 입력과 겹치므로 쓸 수 없다.
          if (!/^[!-\/:-@\[-`{-~]$/.test(key)) throw new ConfigError(`punctMap 키는 기호 한 글자: ${key}`);
          if (typeof val !== "string" || val === "") throw new ConfigError(`punctMap 값이 비었습니다: ${key}`);
          m[key] = val;
        }
        out.punctMap = m;
        break;
      }
      default:
        throw new ConfigError(`바꿀 수 없는 설정: ${k}`);
    }
  }
  return out;
}

/** 설정 파일에 저장한다(임시 파일에 쓴 뒤 이름 바꾸기). */
export async function saveConfig(path: string, c: Config): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(c, null, 2) + "\n");
  await rename(tmp, path);
}
