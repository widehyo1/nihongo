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
// 화면 파일(HTML)은 매번 서버에 확인하게 한다. 캐시 헤더가 없으면 Chrome이 옛 index.html을 그대로 써서
// 다시 빌드한 화면이 보이지 않는다. 이름에 해시가 붙은 assets/는 오래 저장해도 된다.
app.use("/*", async (c, next) => {
  await next();
  if (c.req.path.startsWith("/assets/")) c.header("Cache-Control", "public, max-age=31536000, immutable");
  else c.header("Cache-Control", "no-cache");
});
app.use("/*", serveStatic({ root: webRoot }));

serve({ fetch: app.fetch, hostname: "127.0.0.1", port: config.port }, (info) => {
  console.log(`nihongo: http://127.0.0.1:${info.port}`);
});
