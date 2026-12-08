import { expect, test } from "@playwright/test";

// 서재(T3)와 예습 링크(T19). 글은 .e2e-run/texts(fixtures 복사본)이므로 만들고 지워도 fixtures는 그대로다.
test("새 폴더를 만들고 글을 옮긴 뒤 휴지통으로 보낸다", async ({ page, request }) => {
  await page.goto("/#/");
  page.once("dialog", (d) => void d.accept("e2e-새폴더"));
  await page.locator('[data-folder-act="new"]').click();
  const node = page.locator('.folders .node[data-folder="e2e-새폴더"]');
  await expect(node).toBeVisible();

  // 끌어 놓기 대신 같은 API로 옮기고, 서재가 새 위치를 보이는지 본다
  const res = await request.post("/api/folders/move", { data: { kind: "text", from: "読み付き.txt", to: "e2e-새폴더/読み付き.txt" } });
  expect(res.ok()).toBe(true);
  await page.reload();
  await page.locator('.folders [data-go="e2e-새폴더"]').click();
  await expect(page.locator('li[data-id="e2e-새폴더/読み付き.txt"]')).toBeVisible();

  // 되돌린 뒤 빈 폴더를 휴지통으로
  expect((await request.post("/api/folders/move", { data: { kind: "text", from: "e2e-새폴더/読み付き.txt", to: "読み付き.txt" } })).ok()).toBe(true);
  await page.reload();
  await page.locator('.folders [data-go="e2e-새폴더"]').click();
  page.once("dialog", (d) => void d.accept());
  await page.locator('[data-folder-act="trash"]').click();
  await expect(node).toHaveCount(0);
});

test("서재의 '예습'은 그 글의 text: 덱 학습 화면을 연다", async ({ page }) => {
  await page.goto("/#/?f=e2e");
  const item = page.locator('li[data-id="e2e/メロス.txt"]');
  await item.getByRole("link", { name: "예습" }).click();
  await expect(page).toHaveURL(/#\/study\?deck=text%3Ae2e%2F/);
  await expect(page.getByTestId("study-prompt")).toBeVisible();
});
