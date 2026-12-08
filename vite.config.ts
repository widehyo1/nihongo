/// <reference types="vitest/config" />
import { getRequestListener } from "@hono/node-server";
import { defineConfig, type Plugin } from "vite";
import { createApp } from "./src/server/app.ts";
import { loadConfig } from "./src/server/config.ts";

/** 개발 서버에 Hono API를 붙인다. 프로세스 하나로 화면과 API를 함께 띄운다. */
function apiPlugin(): Plugin {
  return {
    name: "nihongo-api",
    async configureServer(server) {
      // e2e(playwright.config.ts)는 NIHONGO_FAKE_NET=1로 외부 서비스(VocaDB·Fandom)를 가짜로 바꾼다
      const importer = process.env.NIHONGO_FAKE_NET === "1" ? (await import("./tests/e2e/fake-net.ts")).importerDeps() : undefined;
      const listener = getRequestListener(createApp(await loadConfig(), undefined, { importer }).fetch);
      server.middlewares.use((req, res, next) => {
        if (req.url?.startsWith("/api/")) void listener(req, res);
        else next();
      });
    },
  };
}

export default defineConfig({
  root: "src/web",
  plugins: process.env.VITEST ? [] : [apiPlugin()],
  server: { host: "127.0.0.1", port: 5173 },
  build: { outDir: "../../dist/web", emptyOutDir: true },
  test: { root: ".", include: ["tests/**/*.test.ts"] },
});
