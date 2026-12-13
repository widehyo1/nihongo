import { expect, test } from "@playwright/test";

// 연습 화면 나가기 버튼과 결과 카드 버튼. 天気.txt: 今日は良い天気です。 / ｜明日＜あした＞は雨が降るでしょう。
const open = async (page: import("@playwright/test").Page) => {
  await page.goto("/");
  await page.getByRole("link", { name: /今日の天気/ }).first().click();
  await expect(page.getByTestId("status")).toBeVisible();
};

test("시작 전: '← 서재'를 누르면 서재로 돌아간다", async ({ page }) => {
  await open(page);
  const exit = page.locator(".status .exit-btn");
  await expect(exit).toHaveText("← 서재");
  await exit.click();
  await expect(page).toHaveURL(/#\/$/);
  await expect(page.getByRole("link", { name: /今日の天気/ }).first()).toBeVisible();
});

test("IME 모드에서 '← 서재'로 돌아갈 때 검색창이 비어 있고 자동완성이 꺼져 있다", async ({ page }) => {
  await page.goto(`/#/practice/${encodeURIComponent("天気.txt")}?mode=free&input=ime`);
  await expect(page.getByTestId("status")).toBeVisible();
  await expect(page.locator(".line.current .ime-input")).toBeFocused();
  await page.locator(".status .exit-btn").click();
  await expect(page).toHaveURL(/#\/$/);
  const search = page.locator(".lib-search");
  await expect(search).toBeVisible();
  await expect(search).toHaveValue("");
  await expect(search).toHaveAttribute("autocomplete", "off");
});

test("치는 중: '■ 그만두기'는 기록을 저장하고 결과를 보이며, 결과의 버튼으로 다시·서재로 간다", async ({ page }) => {
  await open(page);
  await page.keyboard.type("kyouha");
  const exit = page.locator(".status .exit-btn");
  await expect(exit).toHaveText("■ 그만두기");
  await exit.click();
  const result = page.getByTestId("result");
  await expect(result).toBeVisible();
  await expect(result).toContainText("기록을 저장했습니다");

  await result.getByRole("button", { name: /다시/ }).click();
  await expect(result).toBeHidden();
  await expect(page.locator(".status .exit-btn")).toHaveText("← 서재");

  await page.keyboard.type("kyou");
  await page.locator(".status .exit-btn").click();
  await page.getByTestId("result").getByRole("button", { name: /서재로/ }).click();
  await expect(page).toHaveURL(/#\/$/);
});

test("쪽 결과의 '이어서 치기' 버튼으로 이어 친다", async ({ page, request }) => {
  // 쪽마다 결과 보기를 켜고, 한 쪽 = 한 줄
  const before = (await (await request.get("/api/config")).json()) as { linesPerPage: number; resultPerPage: boolean };
  await request.put("/api/config", { data: { linesPerPage: 1, resultPerPage: true } });
  try {
    await open(page);
    await page.keyboard.type("kyouhayoitenkidesu.");
    await page.keyboard.press("Enter");
    const pr = page.getByTestId("page-result");
    await expect(pr).toBeVisible();
    await pr.getByRole("button", { name: /이어서 치기/ }).click();
    await expect(pr).toBeHidden();
    await expect(page.getByTestId("status")).toHaveAttribute("data-page", "2/2");
    await expect(page.locator(".status .exit-btn")).toHaveText("■ 그만두기");
  } finally {
    await request.put("/api/config", { data: { linesPerPage: before.linesPerPage, resultPerPage: before.resultPerPage } });
  }
});
