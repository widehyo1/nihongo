import { expect, test } from "@playwright/test";

// 연습 결과의 '틀린 글자가 든 단어'(T19): 사전 패널 열기, 단어장에 넣기.
// 天気.txt 첫 줄 今日は良い天気です。 — 天(て)를 た로 틀린다.
const KEY = "天気|てんき";

test.afterEach(async ({ request }) => {
  await request.delete(`/api/vocab?key=${encodeURIComponent(KEY)}`);
});

test("결과 화면에서 틀린 단어를 사전으로 열고 단어장에 넣는다", async ({ page, request }) => {
  await page.goto(`/#/practice/${encodeURIComponent("天気.txt")}?mode=free&input=romaji`);
  await expect(page.getByTestId("status")).toBeVisible();
  await page.keyboard.type("kyouhayoitankidesu.");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");

  const words = page.getByTestId("missed-words");
  await expect(words).toContainText("天気");
  await words.getByRole("button", { name: "天気" }).click();
  const panel = page.locator(".dict-panel");
  await expect(panel).toBeVisible();
  await expect(panel.locator(".dict-word")).toHaveText("天気");
  // 패널 안 Enter는 결과 화면(목록으로)이 받지 않는다
  await panel.getByLabel("찾을 단어").press("Enter");
  await expect(page.getByTestId("result")).toBeVisible();
  await panel.press("Escape");

  await words.getByRole("button", { name: "단어장" }).click();
  await expect(words.getByRole("button", { name: "넣음" })).toBeDisabled();
  const list = (await (await request.get("/api/vocab")).json()) as { words: { key: string; contexts: { textId: string }[] }[] };
  expect(list.words.find((w) => w.key === KEY)?.contexts[0]?.textId).toBe("天気.txt");
});
