import { expect, test } from "@playwright/test";

// 학습 화면(T18): text 덱(예습). e2e/メロス.txt → read:激怒|げきど, hunum:激, hunum:怒 (fixture 사전·상용한자 표).
const HUNUM: Record<string, RegExp> = { 激: /격할 격/, 怒: /성낼 노/ };

test("text 덱 문제에 모두 바르게 답하면 결과 요약이 나온다", async ({ page }) => {
  await page.goto(`/#/study?deck=${encodeURIComponent("text:e2e/メロス.txt")}`);
  const prompt = page.getByTestId("study-prompt");
  await expect(prompt).toBeVisible();
  for (let i = 0; i < 10; i++) {
    if (await page.getByTestId("study-result").isVisible()) break;
    const p = (await prompt.textContent())!.trim();
    if (p === "激怒") {
      await page.keyboard.type("gekido"); // 정답과 꼭 맞으면 Enter 없이 바로 답한다
      // 앞 spec의 연습 기록(아주 빠른 kpm)이 평소 속도가 되므로 '늦음'(1)일 수 있다. 틀림(0)만 아니면 된다
      await expect(page.locator(".feedback .verdict")).toHaveAttribute("data-result", /^[12]$/);
    } else {
      await page.locator(".choices button", { hasText: HUNUM[p]! }).click();
      await expect(page.locator(".feedback .verdict")).toHaveAttribute("data-result", "2");
    }
    await page.keyboard.press("Enter");
  }
  const result = page.getByTestId("study-result");
  await expect(result).toBeVisible();
  await expect(result).toContainText("3문제");
  await expect(result.locator("dd").nth(2)).toHaveText("0"); // 틀림 0
});
