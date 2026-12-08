import { expect, test } from "@playwright/test";

const URL = `/#/practice/${encodeURIComponent("天気.txt")}?mode=free&input=ime`;

test("IME 모드: 확정한 글자를 원문 표기와 비교한다", async ({ page }) => {
  await page.goto(URL);
  const status = page.getByTestId("status");
  await expect(status).toBeVisible();
  await expect(page.locator(".line.current .ime-input")).toBeFocused();

  // insertText는 조합 없이 확정된 입력으로 들어온다(IME를 거친 결과와 같다).
  await page.keyboard.insertText("今日は良い天気です。");
  await expect(status).toHaveAttribute("data-accuracy", "100.00");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("明日は雨が降るでしょう。");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("result")).toHaveAttribute("data-completed", "true");
});

test("IME 모드: 조합 중에는 판정하지 않고, 확정되면 판정한다", async ({ page }) => {
  await page.goto(URL);
  await expect(page.getByTestId("status")).toBeVisible();
  const input = page.locator(".line.current .ime-input");
  // 실제 IME 조합 이벤트 순서를 흉내 낸다: compositionstart → input(isComposing) → compositionend
  await input.evaluate((el: HTMLInputElement) => {
    el.dispatchEvent(new CompositionEvent("compositionstart", { data: "" }));
    el.value = "きょう";
    el.dispatchEvent(new InputEvent("input", { isComposing: true, inputType: "insertCompositionText", data: "きょう" }));
  });
  await expect(page.locator(".line.current .committed")).toHaveText("");
  await expect(page.getByTestId("status")).toHaveAttribute("data-accuracy", "0.00");

  await input.evaluate((el: HTMLInputElement) => {
    el.value = "今日";
    el.dispatchEvent(new CompositionEvent("compositionend", { data: "今日" }));
  });
  await expect(page.locator(".line.current .committed")).toHaveText("今日");
  await expect(page.locator(".line.current .committed .s1")).toHaveCount(2);
  await expect(input).toHaveValue("");
});

test("IME 모드: 틀린 글자 표시와 Backspace", async ({ page }) => {
  await page.goto(URL);
  await expect(page.getByTestId("status")).toBeVisible();
  await page.keyboard.insertText("今日わ");
  await expect(page.locator(".line.current .committed .s2")).toHaveText("わ");
  await page.keyboard.press("Backspace");
  await expect(page.locator(".line.current .committed")).toHaveText("今日");
});

test("목록의 입력 방식 선택이 연습 화면에 반영된다", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "IME" }).click();
  await page.locator('li[data-id="天気.txt"] a.start').click();
  await expect(page.locator(".mode-note")).toContainText("IME 확정 비교");
  await expect(page.locator(".line.current .ime-input")).toBeVisible();
});
