import { expect, test } from "@playwright/test";

// 이 파일의 테스트는 설정을 바꾸므로 끝날 때마다 되돌린다(.e2e-run/config.json).
test.afterEach(async ({ request }) => {
  const res = await request.put("/api/config", {
    data: { textsDir: ".e2e-run/texts", linesPerPage: 5, resultPerPage: false, autoAdvance: false, enterOnly: true, testSeconds: 300 },
  });
  expect(res.ok()).toBe(true);
});

test("설정을 저장하면 연습 화면에 반영되고, 쪽마다 결과를 보는 동안 시간이 멈춘다", async ({ page }) => {
  await page.clock.install();
  await page.goto("/#/settings");
  await expect(page.locator(".topnav .app-version")).toHaveText(/^v\d+\.\d+\.\d+/);
  await expect(page.locator(".settings-version")).toContainText(/v\d+\.\d+\.\d+/);
  await page.getByLabel("쪽당 줄 수").fill("1");
  await page.getByLabel("자유 연습에서 쪽마다 결과 보기").check();
  await page.getByRole("button", { name: "저장" }).click();
  await expect(page.getByRole("status")).toHaveText("저장했습니다");

  await page.goto(`/#/practice/${encodeURIComponent("天気.txt")}?mode=free&input=romaji`);
  const status = page.getByTestId("status");
  await expect(status).toHaveAttribute("data-page", "1/2");
  await page.keyboard.type("kyouhayoitenkidesu.");
  await page.keyboard.press("Enter");

  const pageResult = page.getByTestId("page-result");
  await expect(pageResult).toBeVisible();
  const frozen = await page.getByTestId("timer").textContent();
  await page.clock.runFor(5000);
  await expect(page.getByTestId("timer")).toHaveText(frozen!);

  await expect(pageResult.getByRole("button", { name: /이어서 치기/ })).toBeVisible();
  await expect(pageResult.getByRole("button", { name: /그만두기/ })).toBeVisible();
  await page.keyboard.press("x"); // 닫기만 하고 입력으로 쓰지 않는다
  await expect(pageResult).toBeHidden();
  await expect(status).toHaveAttribute("data-page", "2/2");
  await expect(page.locator(".line.current .typed .s1, .line.current .typed .s2")).toHaveCount(0);
});

test("잘못된 설정은 저장되지 않고 오류를 보여 준다", async ({ page }) => {
  await page.goto("/#/settings");
  await page.getByLabel("글 디렉터리").fill("");
  await page.getByRole("button", { name: "저장" }).click();
  await expect(page.getByRole("status")).toContainText("textsDir");
});

test("타자 검정: 시간이 줄어들고, 끝나면 바로 결과가 나온다", async ({ page }) => {
  await page.clock.install();
  await page.goto(`/#/practice/${encodeURIComponent("天気.txt")}?mode=test&input=romaji`);
  await expect(page.locator(".status .badge")).toContainText("検定");
  await expect(page.getByTestId("timer")).toHaveText("05:00");
  await page.keyboard.type("kyouha");
  await page.clock.runFor(61_000);
  await expect(page.getByTestId("timer")).toHaveText("03:59");
  await page.clock.runFor(240_000);
  const result = page.getByTestId("result");
  await expect(result).toBeVisible();
  await expect(result).toHaveAttribute("data-completed", "false");
  await expect(result).toContainText("기록을 저장했습니다");
});
