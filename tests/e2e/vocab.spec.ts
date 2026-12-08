import { expect, test } from "@playwright/test";

// 단어장(T17): 목록 → 단어 보기 → 문장 → 읽기 화면 그 줄(T19).
const ID = "e2e/メロス.txt";
const KEY = "激怒|げきど";

test.beforeEach(async ({ request }) => {
  const res = await request.post("/api/vocab", { data: { key: KEY, meaning: "격노", context: { textId: ID, line: 1 } } });
  expect(res.ok()).toBe(true);
});
test.afterEach(async ({ request }) => {
  await request.delete(`/api/vocab?key=${encodeURIComponent(KEY)}`);
});

test("단어장 목록에서 단어를 열고, 나온 문장을 누르면 읽기 화면의 그 줄로 간다", async ({ page }) => {
  await page.goto("/#/vocab");
  const row = page.locator(".vocab-table tr", { hasText: "激怒" });
  await expect(row.locator(".vocab-reading")).toHaveText("げきど");
  await expect(row.locator(".vocab-meaning")).toContainText("격노");
  await expect(page.locator(".vocab-study")).toHaveAttribute("href", "#/study?deck=vocab");

  await row.locator(".vocab-word a").click();
  await expect(page.locator(".vocab-big")).toHaveText("激怒");
  await page.locator(".vocab-sentences a").first().click();
  await expect(page).toHaveURL(/#\/reading\/.+\?line=1$/);
  await expect(page.locator('.rline[data-line="1"]')).toHaveClass(/focus/);
  await expect(page.locator('.rline[data-line="1"] .seg.vocab-mark').first()).toBeVisible();
});
