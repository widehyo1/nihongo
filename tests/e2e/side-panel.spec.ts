import { expect, test } from "@playwright/test";

// 옆 패널(T14 마무리): 가나 입력표·사전 탭, 연습 시작 전 사전, 뜻 골라 단어장에 넣기.
// 글과 사전은 global-setup이 만든 e2e/メロス.txt와 fixture 사전이다.
const ID = "e2e/メロス.txt";
const KEY = "激怒|げきど";

test.afterEach(async ({ request }) => {
  await request.delete(`/api/vocab?key=${encodeURIComponent(KEY)}`);
});

test("연습 시작 전에 단어를 누르면 사전 탭이 열리고, 시작하면 사전 탭이 막힌다", async ({ page }) => {
  await page.goto(`/#/practice/${encodeURIComponent(ID)}?mode=free`);
  await expect(page.getByTestId("status")).toBeVisible();
  await expect(page.locator("footer .dict-hint")).toBeVisible();
  const panel = page.locator(".side-panel");

  await page.locator(".src [data-s]", { hasText: "激" }).first().click();
  await expect(panel).toBeVisible();
  const dictTab = panel.getByRole("tab", { name: "사전" });
  await expect(dictTab).toHaveAttribute("aria-selected", "true");
  await expect(panel.locator(".dict-word")).toHaveText("激怒");

  // Tab: 사전 탭이 보이면 가나 입력표 탭으로 바꾼다
  await page.locator(".practice .lines").click();
  await page.keyboard.press("Tab");
  await expect(panel.getByRole("tab", { name: /가나 입력표/ })).toHaveAttribute("aria-selected", "true");
  await expect(panel.frameLocator("iframe").getByRole("heading", { name: "청음" })).toBeVisible();

  // 시작하면 사전 탭을 쓸 수 없다
  await page.keyboard.press("Tab"); // 닫기
  await expect(panel).toBeHidden();
  await page.keyboard.type("mu");
  await expect(page.locator("footer .dict-hint")).toBeHidden();
  await page.keyboard.press("Tab");
  await expect(panel).toBeVisible();
  await expect(dictTab).toBeDisabled();
  // 시작 뒤에는 단어를 눌러도 사전이 열리지 않는다
  await page.keyboard.press("Tab");
  await page.locator(".src [data-s]", { hasText: "激" }).first().click();
  await expect(panel).toBeHidden();
});

test("뜻풀이 옆 ＋로 그 뜻을 골라 단어장에 넣는다", async ({ page, request }) => {
  await page.goto(`/#/reading/${encodeURIComponent(ID)}`);
  await page.locator('.rline[data-line="1"] .seg', { hasText: "激" }).first().click();
  await page.locator(".edit-panel .dict-open").click();
  const panel = page.locator(".side-panel");
  await expect(panel.locator(".dict-word")).toHaveText("激怒");

  const row = panel.locator(".dict-tab .dict-sense-row").first();
  const sense = (await row.locator(".dict-sense").textContent())!.trim();
  await row.locator(".dict-pick").click();
  await expect(page.locator(".vocab-toast")).toContainText(`단어장에 넣었습니다: 激怒 — ${sense}`);

  const r = await request.get(`/api/vocab/word?key=${encodeURIComponent(KEY)}`);
  expect(r.ok()).toBe(true);
  const j = (await r.json()) as { word: { meaning: string } };
  expect(j.word.meaning).toBe(sense);

  // 다른 탭의 뜻으로 다시 고르면 뜻이 바뀐다
  await panel.getByRole("tab", { name: /일일/ }).click();
  const row2 = panel.locator(".dict-tab .dict-sense-row").first();
  const sense2 = (await row2.locator(".dict-sense").textContent())!.trim();
  await row2.locator(".dict-pick").click();
  await expect(page.locator(".vocab-toast").last()).toContainText(`뜻을 바꿨습니다: 激怒 — ${sense2}`);
});
