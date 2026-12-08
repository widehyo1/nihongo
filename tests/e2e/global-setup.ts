import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { closeDicts, importDict } from "../../src/server/dict/index.ts";

const RUN = ".e2e-run";
const DICT = "tests/fixtures/dict";

/**
 * e2e 준비. 매번 새로 만든다.
 * - 기록(.e2e-run/data)을 비우고, 작은 fixture 사전을 .e2e-run/data/dict/dict.sqlite로 가져온다(사전 패널·학습·한자 화면용).
 * - 글은 tests/fixtures/texts를 .e2e-run/texts로 복사해 쓴다. 서재(새 폴더·휴지통)와 가져오기(저장)가 fixtures를 건드리지 않게 한다.
 *   사전·단어장·학습용 글 e2e/メロス.txt를 더한다(fixture 사전과 상용한자 표에 있는 激怒).
 */
export default async function globalSetup() {
  const data = join(RUN, "data");
  const texts = join(RUN, "texts");
  await rm(data, { recursive: true, force: true });
  await rm(texts, { recursive: true, force: true });
  await cp("tests/fixtures/texts", texts, { recursive: true, verbatimSymlinks: true });
  await mkdir(join(texts, "e2e"), { recursive: true });
  await writeFile(join(texts, "e2e", "メロス.txt"), "# メロス\n村は静かだった。\nメロスは激怒した。\n");
  await importDict(
    data,
    { ja: join(DICT, "jawiki.jsonl"), ko: join(DICT, "kowiki.jsonl"), jmdict: join(DICT, "jmdict.json.zip"), kanji: join(DICT, "kanji.zip") },
    () => {},
  );
  closeDicts();
}
