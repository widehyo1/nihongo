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

test("입력표 아래 버튼으로 2쪽(특수 입력)을 열고, 넘긴 뒤에도 입력이 이어진다", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: /今日の天気/ }).click();
  await expect(page.getByTestId("status")).toBeVisible();
  await page.keyboard.press("Tab");
  const frame = page.locator(".side-panel").frameLocator("iframe");
  await expect(frame.getByRole("heading", { name: "청음" })).toBeVisible();

  await frame.getByRole("button", { name: /특수 입력/ }).click();
  await expect(frame.getByRole("heading", { name: /작은 글자/ })).toBeVisible();
  await expect(frame.getByRole("heading", { name: "청음" })).toBeHidden();
  await expect(frame.locator("#page2")).toContainText("saxa");

  await page.keyboard.type("kyou");
  await expect(page.locator(".line.current .typed .s1")).toHaveCount(3);

  await frame.getByRole("button", { name: /가나 입력표/ }).click();
  await expect(frame.getByRole("heading", { name: "청음" })).toBeVisible();
  await expect(page.locator(".side-panel")).toBeVisible();
});
