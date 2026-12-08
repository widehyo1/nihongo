import { expect, test } from "@playwright/test";

// records.spec는 practice.spec 뒤에 돈다(파일 이름 순, workers 1). 天気.txt는 2줄.
test("중간에 Esc로 그만두면 결과가 저장되고, 목록에서 이어 칠 수 있다", async ({ page }) => {
  await page.goto("/");
  await page.locator('li[data-id="天気.txt"] a.start').click();
  await expect(page.getByTestId("status")).toBeVisible();
  await page.keyboard.type("kyouhayoitenkidesu.");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");

  const result = page.getByTestId("result");
  await expect(result).toHaveAttribute("data-completed", "false");
  await expect(result).toContainText("기록을 저장했습니다");
  await page.keyboard.press("Escape");

  const item = page.locator('li[data-id="天気.txt"]');
  await expect(item.locator(".meta")).toContainText(/최고 \d+타\/분/);
  await item.getByRole("link", { name: "이어서 2행부터" }).click();
  await expect(page.getByTestId("status")).toContainText("2행부터");
  await expect(page.locator(".line.current .src")).toContainText("明日");
});

test("끝까지 치면 이어 치기 제안이 사라진다", async ({ page }) => {
  await page.goto("/");
  await page.locator('li[data-id="天気.txt"]').getByRole("link", { name: "이어서 2행부터" }).click();
  await expect(page.getByTestId("status")).toBeVisible();
  await page.keyboard.type("ashitahaamegafurudeshou.");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("result")).toHaveAttribute("data-completed", "true");
  await expect(page.getByTestId("result")).toContainText("기록을 저장했습니다");
  await page.keyboard.press("Enter");
  await expect(page.locator('li[data-id="天気.txt"] .resume')).toHaveCount(0);
});

// 長い段落.txt: "あいうえお"×60 한 문단 → 화면에서 여러 줄로 나뉜다.
const ROMA: Record<string, string> = { あ: "a", い: "i", う: "u", え: "e", お: "o" };
test("긴 문단 중간에서 그만두면 그 화면 줄부터 이어 친다", async ({ page }) => {
  await page.goto("/");
  await page.locator('li[data-id="長い段落.txt"] a.start').click();
  await expect(page.getByTestId("status")).toBeVisible();
  const lines = page.locator(".line .src");
  expect(await lines.count()).toBeGreaterThan(1);
  const first = (await lines.nth(0).textContent())!;
  const second = (await lines.nth(1).textContent())!;
  await page.keyboard.type([...first].map((c) => ROMA[c]).join(""));
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("result")).toContainText("기록을 저장했습니다");
  await page.keyboard.press("Escape");

  await page.locator('li[data-id="長い段落.txt"]').getByRole("link", { name: "이어서 1행 중간부터" }).click();
  await expect(page.getByTestId("status")).toContainText("1행 중간부터");
  // 화면 폭이 같으므로 이어 친 첫 줄은 그만두기 전의 두 번째 화면 줄과 같다.
  await expect(page.locator(".line.current .src")).toHaveText(second);
});
