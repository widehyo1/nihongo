import { expect, test } from "@playwright/test";

test("서재에서 독음 연습 진입 → 숨김 확인 → 단어 선택 부분 노출 → 취약 카드 등록 → 복습 덱 이동", async ({ page }) => {
  await page.goto("/#/?f=e2e");
  const row = page.locator('li[data-id="e2e/メロス.txt"]');
  await expect(row).toBeVisible();
  await row.locator("a.read-practice-link").click();

  await expect(page).toHaveURL(/#\/read-practice\//);
  await expect(page.locator(".read-practice h1")).toHaveText("독음 연습");

  // 1. 기본 후리가나 숨김 상태에서는 어떤 <rt>도 DOM에 노출되지 않는다
  await expect(page.locator(".rp-lines rt")).toHaveCount(0);

  // 2. 한자 단어(激怒) 클릭 시 해당 범위만 후리가나가 표시된다
  const gekido = page.locator(".rp-seg", { hasText: "激怒" }).first();
  await gekido.click();
  await expect(page.locator(".rp-lines rt")).toHaveCount(1);
  await expect(page.locator(".rp-lines rt").first()).toHaveText("げきど");
  await expect(page.locator(".rp-eval-panel")).toBeVisible();

  // 3. 일본어 키보드 입력 없이 자기 평가 후 완료·결과 화면으로 이동
  await page.locator('.rp-rating-btns button[data-rating="recognized_by_reading"]').click();
  await expect(page.locator(".rp-status")).toContainText("독음을 보니 아는 단어");

  await page.locator(".rp-finish-btn").click();
  await expect(page.locator(".rp-result h1")).toHaveText("독음 연습 결과");
  await expect(page.locator(".rp-card-table tbody tr")).toHaveCount(1);

  // 4. 복습 카드 등록(reading-weak) 후 학습 화면의 독음 취약 덱으로 진입
  await page.locator(".rp-register-btn").click();
  await expect(page.locator(".rp-register-msg")).toContainText("등록 완료");

  await page.locator(".rp-study-weak").click();
  await expect(page).toHaveURL(/#\/study\?deck=tag%3Areading-weak/);
  await expect(page.locator(".study h1")).toContainText("독음 취약");
  await expect(page.getByTestId("study-prompt")).toContainText("激怒");
});
