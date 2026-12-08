/** 운영 실행: `npm start` (vite build 후 dist/web을 정적 제공). 127.0.0.1에만 바인딩한다. */
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { fileURLToPath } from "node:url";
import { relative } from "node:path";
import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";

const config = await loadConfig();
const app = createApp(config);
const webRoot = relative(process.cwd(), fileURLToPath(new URL("../../dist/web", import.meta.url)));
app.use("/*", serveStatic({ root: webRoot }));

serve({ fetch: app.fetch, hostname: "127.0.0.1", port: config.port }, (info) => {
  console.log(`nihongo: http://127.0.0.1:${info.port}`);
});
