import { defineConfig } from "@playwright/test";
import { copyFileSync, mkdirSync } from "node:fs";

// 설정 화면 테스트가 저장소의 tests/e2e/config.json을 고치지 않도록, 실행마다 복사본을 쓴다.
// test-results/는 Playwright가 실행 시작 때 비우므로 쓰지 않는다.
mkdirSync(".e2e-run", { recursive: true });
copyFileSync("tests/e2e/config.json", ".e2e-run/config.json");

// 테스트용 설정(tests/e2e/config.json)으로 개발 서버를 띄운다. 글은 tests/fixtures/texts, 기록은 .e2e-run/data.
export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  workers: 1,
  timeout: 30_000,
  use: { baseURL: "http://127.0.0.1:5174", viewport: { width: 1400, height: 900 } },
  webServer: {
    command: "npx vite --port 5174 --strictPort",
    url: "http://127.0.0.1:5174/api/config",
    env: { NIHONGO_CONFIG: ".e2e-run/config.json" },
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
