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
  // 왼쪽이 '앱에서 보일 모양', 오른쪽이 '원문'
  const [outBox, rawBox] = await Promise.all([preview.locator(".pv-out").boundingBox(), preview.locator(".pv-raw").boundingBox()]);
  expect(outBox!.x).toBeLessThan(rawBox!.x);
  // 괄호 읽기 今日（きょう）가 ＜＞ 루비로 바뀐 모양 + 나머지 한자의 자동 요미가나
  await expect(preview.locator(".pv-out")).toContainText("今日");
  await expect(preview.locator(".pv-out rt").first()).toHaveText("きょう");
  await expect(preview.locator(".pv-out .seg.auto", { hasText: "天気" }).locator("rt")).toHaveText("てんき");

  // 원문에 제목 줄이 없으므로 미리보기 제목 줄에는 줄번호가 없고, 가사 첫 줄이 1번으로 원문과 맞는다
  await expect(preview.locator(".pv-out .ol.title .ol-ln.empty")).toHaveCount(1);
  await expect(preview.locator(".pv-out button.ol-ln").first()).toHaveText("1");

  // 원문 수정이 닫혀 있을 때 왼쪽 줄번호를 클릭하면 원문 보기의 해당 줄이 강조·스크롤된다
  await preview.locator('.pv-out .ol-ln[data-display-line="3"]').click();
  await expect(preview.locator('.pv-raw .rl[data-raw-line="4"]')).toHaveClass(/jump-hi/);

  // 원문 수정을 연 상태에서 왼쪽 줄번호를 클릭하면 textarea의 해당 줄로 이동·선택된다
  await preview.getByRole("button", { name: "원문 수정" }).click();
  await expect(preview.locator(".raw-edit-wrap .ta-gutter")).toBeVisible();
  await preview.locator('.pv-out .ol-ln[data-display-line="3"]').click();
  await expect(preview.locator(".raw-edit-wrap .ta-gutter .gl.active")).toHaveText("4");
  const selected = await preview.locator("textarea.raw-edit").evaluate((el) => {
    const t = el as HTMLTextAreaElement;
    return t.value.slice(t.selectionStart, t.selectionEnd);
  });
  expect(selected).toBe("明日も晴れ");
  await preview.getByRole("button", { name: "수정 끝" }).click();

  await preview.getByRole("button", { name: "저장" }).click();

  // 저장하면 검색 목록으로 돌아오고, 그 줄에 '가져옴'
  await expect(page.locator(".imp-msg")).toContainText(SAVED);
  await expect(preview).toBeHidden();
  await expect(page.locator('.imp-results li:has(button[data-song="424242"]) .tag.imported')).toBeVisible();
  const texts = (await (await request.get("/api/texts")).json()) as { id: string }[];
  expect(texts.map((t) => t.id)).toContain(SAVED);
  const meta = (await (await request.get(`/api/import/meta?id=${encodeURIComponent(SAVED)}`)).json()) as { meta: { vocadbSongId: number } };
  expect(meta.meta.vocadbSongId).toBe(424242);

  await page.locator(".imp-msg").getByRole("link", { name: "서재에서 보기" }).click();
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

test("P의 곡 목록에서 미리 보고 '← 목록으로', 저장하면 같은 P 목록으로 돌아온다", async ({ page }) => {
  await page.goto("/#/import?mode=p&artist=777&an=" + encodeURIComponent("試験*27"));
  const row = page.locator('.imp-results li:has(button[data-song="424242"])');
  await expect(page.locator(".artist-head")).toContainText("試験*27의 곡");
  await row.locator("button.pick").click();
  const preview = page.locator(".imp-preview");
  await expect(preview).toBeVisible();
  await expect(page.locator(".imp-results")).toBeHidden();
  await expect(page).toHaveURL(/artist=777.*song=424242/);

  await preview.getByRole("button", { name: "← 목록으로" }).click();
  await expect(preview).toBeHidden();
  await expect(row).toBeVisible();
  await expect(page).not.toHaveURL(/song=/);

  await row.locator("button.pick").click();
  await preview.getByRole("button", { name: "저장" }).click();
  await expect(page.locator(".imp-msg")).toContainText(SAVED);
  await expect(page.locator(".artist-head")).toContainText("試験*27의 곡");
  await expect(row.locator(".tag.imported")).toBeVisible();
  await expect(page).toHaveURL(/mode=p.*artist=777/);
});

test("곡을 연 주소로 새로고침하면 목록과 미리보기가 함께 돌아온다", async ({ page }) => {
  await page.goto("/#/import?mode=p&artist=777&an=" + encodeURIComponent("試験*27") + "&song=424242");
  await expect(page.locator(".imp-preview")).toBeVisible();
  await page.locator(".imp-preview").getByRole("button", { name: "← 목록으로" }).click();
  await expect(page.locator('.imp-results button[data-song="424242"]')).toBeVisible();
});
