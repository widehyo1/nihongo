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
      const listener = getRequestListener(createApp(await loadConfig()).fetch);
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
