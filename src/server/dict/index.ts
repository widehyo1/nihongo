/** 사전 저장소 (docs/06 §5.1, §6, §10 T9). T13 사전 API·05 한자 화면이 여기서 가져다 쓴다. */
export { SOURCES, dictPath, sourcePageUrl, type ImportMeta, type SourceId, type SourceInfo } from "./db.ts";
export { importDict, importKanjiBytes, type ImportFiles } from "./importer.ts";
export { type KanjiRow, parseHunum, parseOnKun } from "./kanji.ts";
export { isKana, stemKey, toHiragana } from "./kana.ts";
export {
  Dict, IMPORT_HINT, closeDicts, openDict,
  type DictEntry, type LookupOptions, type SourceResult, type WordLookup,
} from "./lookup.ts";
export { type InstallState, type Installer, type FetchLike, createInstaller } from "./install.ts";
