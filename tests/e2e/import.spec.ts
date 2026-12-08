import { expect, test } from "@playwright/test";

// 가져오기(T7·T8). VocaDB는 가짜(tests/e2e/fake-net.ts: 곡 424242 '試験の歌', P '試験P').
const SAVED = "vocaloid/試験P/試験の歌.txt";

test.afterEach(async ({ request }) => {
  await request.post("/api/folders/trash", { data: { kind: "folder", path: "vocaloid" } });
});

test("VocaDB에서 찾아 미리 보고 저장하면 서재에 글이 생긴다", async ({ page, request }) => {
  await page.goto("/#/import?q=" + encodeURIComponent("試験"));
  await page.locator('.imp-results button.pick[data-song="424242"]').click();
  const preview = page.locator(".imp-preview");
  await expect(preview).toBeVisible();
  // 괄호 읽기 今日（きょう）가 ＜＞ 루비로 바뀐 모양
  await expect(preview.locator(".pv-out")).toContainText("今日");
  await expect(preview.locator(".pv-out rt").first()).toHaveText("きょう");
  await preview.getByRole("button", { name: "저장" }).click();

  await expect(page.locator(".imp-done")).toContainText(SAVED);
  const texts = (await (await request.get("/api/texts")).json()) as { id: string }[];
  expect(texts.map((t) => t.id)).toContain(SAVED);
  const meta = (await (await request.get(`/api/import/meta?id=${encodeURIComponent(SAVED)}`)).json()) as { meta: { vocadbSongId: number } };
  expect(meta.meta.vocadbSongId).toBe(424242);

  await page.getByRole("link", { name: "서재에서 보기" }).click();
  await expect(page.locator(`li[data-id="${SAVED}"]`)).toBeVisible();
});

test("P로 찾기: P를 고르면 그 P의 곡 목록, 정렬을 바꾼다", async ({ page }) => {
  await page.goto("/#/import");
  await page.getByLabel("P", { exact: true }).check();
  const q = page.getByLabel("P 이름");
  await q.fill("shiken27"); // 표기가 달라도 글자·숫자 경계로 다시 찾는다
  await q.press("Enter");
  const pick = page.locator('.imp-results button.pick[data-artist="777"]');
  await expect(pick).toHaveText("試験*27");
  await pick.click();
  await expect(page.locator(".artist-head")).toContainText("試験*27의 곡");
  await expect(page.locator('.imp-results button.pick[data-song="424242"]')).toBeVisible();
  await expect(page).toHaveURL(/mode=p.*artist=777/);
  await page.getByRole("button", { name: "최신순" }).click();
  await expect(page.getByRole("button", { name: "최신순" })).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/sort=new/);
  await page.getByRole("button", { name: "다른 P 고르기" }).click();
  await expect(pick).toBeVisible();
});
