import { expect, test } from "@playwright/test";

// 사전 패널(T14)·단어장에 넣기(T17)·한자 카드 링크(T19). 사전은 global-setup이 가져온 fixture 사전이다.
const ID = "e2e/メロス.txt";
const KEY = "激怒|げきど";

test.afterEach(async ({ request }) => {
  await request.delete(`/api/vocab?key=${encodeURIComponent(KEY)}`);
});

test("읽기 화면에서 한자를 누르면 아래 편집 칸과 함께 사전 패널이 바로 열린다", async ({ page }) => {
  await page.goto(`/#/reading/${encodeURIComponent(ID)}`);
  const row = page.locator('.rline[data-line="1"]');
  await row.locator(".seg", { hasText: "激" }).first().click();

  // 아래 편집 칸에 단어가 채워지고 초점도 유지된다
  await expect(page.locator(".edit-panel:not(.bulk-panel)")).toBeVisible();
  await expect(page.locator(".edit-panel .sel-surface")).toHaveText("激怒");
  await expect(page.getByLabel("읽기")).toBeFocused();

  // 별도로 [사전] 버튼을 누르지 않아도 사전 패널이 바로 열린다
  const panel = page.locator(".side-panel");
  await expect(panel).toBeVisible();
  await expect(panel.locator(".dict-word")).toHaveText("激怒");
  await expect(panel.locator(".dict-reading")).toHaveText("げきど");
  // 일한 탭이 먼저 보이고, 출처 표시가 있다
  await expect(panel.locator(".dict-tab")).toContainText("격노");
  await expect(panel.locator(".dict-sources")).toContainText("CC BY-SA");
  await expect(panel.locator(".dict-kanji-list")).toContainText("격할 격");

  await panel.getByRole("button", { name: "단어장에 넣기", exact: true }).click();
  await expect(page.locator(".vocab-toast")).toContainText("단어장에 넣었습니다: 激怒");
  // 단어장 단어 밑줄
  await expect(row.locator(".seg.vocab-mark").first()).toBeVisible();
  await panel.press("Escape");
  await expect(panel).toBeHidden();
});

test("고른 한자는 한자 카드로 이어진다", async ({ page }) => {
  await page.goto(`/#/reading/${encodeURIComponent(ID)}`);
  await page.locator('.rline[data-line="1"] .seg', { hasText: "激" }).first().click();
  await page.locator(".edit-panel .kanji-links").getByRole("link", { name: "激" }).click();
  await expect(page).toHaveURL(/#\/kanji\//);
  await expect(page.locator(".kanji-big")).toHaveText("激");
  await expect(page.locator(".kanji-hunum")).toContainText("격할 격");
});
