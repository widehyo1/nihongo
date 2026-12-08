import { expect, test } from "@playwright/test";

// 天気.txt: 今日は良い天気です。 / ｜明日＜あした＞は雨が降るでしょう。
// 단위 수: 12 + 14 = 26
test("목록에서 글을 골라 한 쪽을 끝까지 치고, 틀린 키 하나가 정확도에 반영된다", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: /今日の天気/ }).click();

  const header = page.getByTestId("status");
  await expect(header).toHaveAttribute("data-page", "1/1");
  await expect(page.locator(".src ruby").first()).toContainText("今日");

  await page.keyboard.type("kyouhayoitenkidesu.");
  await expect(header).toHaveAttribute("data-accuracy", "100.00");
  await page.keyboard.press("Enter");

  // 두 번째 줄: 雨(あめ)를 あね로 한 글자 틀린다
  await page.keyboard.type("ashitahaanegafurudesyou.");
  await expect(header).toHaveAttribute("data-accuracy", ((25 / 26) * 100).toFixed(2));
  await expect(page.locator(".line.current .typed .s2")).toHaveText("ね");
  await expect(page.getByTestId("timer")).toHaveText(/^\d\d:\d\d$/);

  await page.keyboard.press("Enter");
  const result = page.getByTestId("result");
  await expect(result).toBeVisible();
  await expect(result).toContainText("96");
});

test("조합 중 로마자는 입력 줄에 보이고, 맞지 않으면 틀림 표시", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: /今日の天気/ }).click();
  await expect(page.getByTestId("status")).toBeVisible(); // 화면이 뜨기 전 키 입력은 버려진다
  await page.keyboard.type("ky");
  await expect(page.locator(".line.current .pending")).toHaveText("ky");
  await expect(page.locator(".line.current .pending")).toHaveClass(/ok/);
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("t");
  await expect(page.locator(".line.current .pending")).toHaveClass(/bad/);
});

test("Esc로 목록으로 돌아간다", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: /今日の天気/ }).click();
  await expect(page.getByTestId("status")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("link", { name: /今日の天気/ })).toBeVisible();
});
