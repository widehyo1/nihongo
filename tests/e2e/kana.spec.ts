import { expect, test } from "@playwright/test";

test("연습 중 Tab으로 가나 입력표를 열고 닫는다. 연 동안에도 입력은 이어진다", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: /今日の天気/ }).click();
  await expect(page.getByTestId("status")).toBeVisible();
  const panel = page.locator(".side-panel");
  await expect(panel).toBeHidden();

  await page.keyboard.press("Tab");
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("tab", { name: /가나 입력표/ })).toHaveAttribute("aria-selected", "true");
  await expect(panel.frameLocator("iframe").getByRole("heading", { name: "청음" })).toBeVisible();
  await expect(panel.frameLocator("iframe").locator("#seion td").first()).toContainText("あ");

  await page.keyboard.type("kyou");
  await expect(page.locator(".line.current .typed .s1")).toHaveCount(3); // き ょ う

  await page.keyboard.press("F1");
  await expect(panel).toBeHidden();
  await page.locator(".status .kana-toggle").click();
  await expect(panel).toBeVisible();
});

test("목록에서 가나 입력표 화면으로 간다", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "가나 입력표" }).click();
  await expect(page).toHaveURL(/#\/kana$/);
  await expect(page.frameLocator(".kana-frame").getByRole("heading", { name: "요음" })).toBeVisible();
});
