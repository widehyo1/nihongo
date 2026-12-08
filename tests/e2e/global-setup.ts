import { rm } from "node:fs/promises";

// e2e 기록(.e2e-run/data)을 매번 비우고 시작한다.
export default async function globalSetup() {
  await rm(".e2e-run/data", { recursive: true, force: true });
}
