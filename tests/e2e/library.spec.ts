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

test("새 폴더에서 '새 글'을 작성·미리보기·저장하고 연습·휴지통까지 동작한다", async ({ page, request }) => {
  const folder = "e2e-작성폴더";
  try {
    await page.goto("/#/");
    page.once("dialog", (d) => void d.accept(folder));
    await page.locator('[data-folder-act="new"]').click();
    await page.locator(`.folders [data-go="${folder}"]`).click();

    await page.locator(".folder-actions a.folder-new-text").click();
    await expect(page).toHaveURL(new RegExp(`#/new\\?f=${encodeURIComponent(folder)}`));
    await expect(page.locator('input[name="folder"]')).toHaveValue(folder);

    await page.locator('input[name="title"]').fill("自作テスト");
    await expect(page.locator('input[name="name"]')).toHaveValue("自作テスト.txt");
    const ta = page.getByLabel("원문");
    await ta.fill("今日（こんにち）は天気です。\n明日も晴れです。");

    // 괄호 읽기 변환 + 자동 요미가나 미리보기 + 줄번호 일치 확인
    const conv = page.getByRole("button", { name: /괄호 읽기 → ＜＞/ });
    await expect(conv).toBeVisible();
    await conv.click();
    await expect(page.locator(".raw-olines .ol.title .ol-ln.empty")).toHaveCount(1);
    await expect(page.locator(".raw-olines ruby").first()).toHaveText("今日こんにち");
    await expect(page.locator(".raw-olines .seg.auto", { hasText: "天気" }).locator("rt")).toHaveText("てんき");

    // 저장하면 해당 서재 폴더로 돌아오고 '바로 연습' 링크와 글 목록에 보인다
    await page.locator(".new-text .raw-save").click();
    await expect(page.locator(".lib-msg")).toContainText(`${folder}/自作テスト.txt`);
    const row = page.locator(`li[data-id="${folder}/自作テスト.txt"]`);
    await expect(row).toBeVisible();

    // 연습 화면 진입 확인
    await row.locator("a.start").click();
    await expect(page.getByTestId("status")).toBeVisible();
    await expect(page.locator(".line.current .src rt").first()).toHaveText("こんにち");
  } finally {
    await request.post("/api/folders/trash", { data: { kind: "folder", path: folder } });
  }
});

test("서재 내보내기 ZIP으로 다른 서재/삭제된 글을 다시 가져올 수 있다", async ({ page, request }) => {
  const folder = "e2e-이전폴더";
  const id = `${folder}/옮길글.txt`;
  try {
    const created = await request.post("/api/text-raw", {
      data: { folder, title: "옮길글", raw: "今日は良い天気です。\n" },
    });
    expect(created.status()).toBe(201);

    // 서재 내보내기 ZIP 받기
    const expRes = await request.get("/api/library/export");
    expect(expRes.ok()).toBe(true);
    const zipBuf = Buffer.from(await expRes.body());

    // 폴더를 휴지통으로 지운 뒤 서재 UI에서 ZIP으로 다시 가져오기
    await request.post("/api/folders/trash", { data: { kind: "folder", path: folder } });
    await page.goto("/#/");
    await expect(page.locator(`.folders .node[data-folder="${folder}"]`)).toHaveCount(0);

    await page.locator("[data-lib-import]").click();
    await page.locator('.lib-import-form input[name="zip"]').setInputFiles({
      name: "nihongo-library.zip",
      mimeType: "application/zip",
      buffer: zipBuf,
    });
    await page.locator('.lib-import-form button[type="submit"]').click();
    await expect(page.locator(".lib-msg")).toContainText("서재를 가져왔습니다");
    await page.locator(`.folders [data-go="${folder}"]`).click();
    await expect(page.locator(`li[data-id="${id}"]`)).toBeVisible();
  } finally {
    await request.post("/api/folders/trash", { data: { kind: "folder", path: folder } });
  }
});
