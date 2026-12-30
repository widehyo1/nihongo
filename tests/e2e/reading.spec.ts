import { expect, test } from "@playwright/test";

const ID = "天気.txt";
// 다른 spec도 天気.txt를 쓰므로 고친 읽기를 매번 되돌린다.
test.afterEach(async ({ request }) => {
  const t = (await (await request.get(`/api/texts/${encodeURIComponent(ID)}`)).json()) as {
    sha1: string;
    lines: { segments: { span: [number, number] }[] }[];
  };
  for (const [line, l] of t.lines.entries()) {
    const end = l.segments.at(-1)!.span[1];
    const res = await request.put(`/api/texts/${encodeURIComponent(ID)}/reading`, {
      data: { sha1: t.sha1, line, start: 0, end, reading: null },
    });
    expect(res.ok()).toBe(true);
  }
});

test("읽기를 고치고(범위 합치기 포함) 연습 화면의 목표에 반영된다", async ({ page }) => {
  await page.goto("/");
  await page.locator(`li[data-id="${ID}"] a.reading-link`).click();
  const row = page.locator('.rline[data-line="0"]');
  await expect(row).toContainText("今日");

  // 良 + い 를 합쳐 よい
  await row.locator(".seg", { hasText: "良" }).click();
  await row.locator(".seg", { hasText: /^い$/ }).click({ modifiers: ["Shift"] });
  await expect(page.locator(".sel-surface")).toHaveText("良い");
  await page.getByLabel("읽기").fill("よい");
  await page.keyboard.press("Enter");
  await expect(row.locator(".seg.user")).toHaveText("良いよい");

  // 今日 → こんにち
  await row.locator(".seg", { hasText: "今日" }).click();
  await page.getByLabel("읽기").fill("コンニチ");
  await page.keyboard.press("Enter");
  await expect(row.locator(".seg.user", { hasText: "今日" }).locator("rt")).toHaveText("こんにち");

  // 연습 화면: 고친 읽기로 판정한다
  await page.getByRole("link", { name: "연습하기" }).click();
  await expect(page.getByTestId("status")).toBeVisible();
  await expect(page.locator(".line.current .src rt").first()).toHaveText("こんにち");
  await page.keyboard.type("konnnichihayoitenkidesu.");
  await expect(page.getByTestId("status")).toHaveAttribute("data-accuracy", "100.00");
});

test("가나가 아닌 읽기는 저장되지 않고, 원래대로 되돌릴 수 있다", async ({ page }) => {
  await page.goto(`/#/reading/${encodeURIComponent(ID)}`);
  const row = page.locator('.rline[data-line="0"]');
  await row.locator(".seg", { hasText: "今日" }).click();
  await page.getByLabel("읽기").fill("kyou");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status")).toContainText("가나");

  await page.getByLabel("읽기").fill("こんにち");
  await page.keyboard.press("Enter");
  await expect(row.locator(".seg.user")).toHaveCount(1);
  await row.locator(".seg.user").click();
  await page.getByRole("button", { name: "원래대로" }).click();
  await expect(row.locator(".seg.user")).toHaveCount(0);
  await expect(row.locator(".seg", { hasText: "今日" }).locator("rt")).toHaveText("きょう");
});

test("연습을 시작하면 읽기 고치기 링크가 숨고, 결과 화면에서 다시 들어갈 수 있다", async ({ page }) => {
  await page.goto(`/#/practice/${encodeURIComponent(ID)}?mode=free&input=romaji`);
  const link = page.locator("footer .reading-link");
  await expect(link).toBeVisible();
  await page.keyboard.type("k");
  await expect(link).toBeHidden();
  await page.keyboard.press("Escape");
  await page.getByTestId("result").getByRole("link", { name: "읽기 고치기" }).click();
  await expect(page.locator(".reading .rline").first()).toBeVisible();
});

test("원문 수정: 앱 안에서 후리가나를 고쳐 미리 보고 저장한다", async ({ page, request }) => {
  // 원본을 기억해 두었다가 테스트 뒤에 되돌린다
  const orig = (await (await request.get(`/api/text-raw?id=${encodeURIComponent(ID)}`)).json()) as { sha1: string; raw: string };
  try {
    await page.goto(`/#/reading/${encodeURIComponent(ID)}`);
    await page.getByRole("button", { name: "원문 수정" }).click();
    const ta = page.getByLabel("원문 수정");
    await expect(ta).toBeVisible();
    await expect(ta).toHaveValue(orig.raw);

    // 왼쪽이 '앱에서 보일 모양', 오른쪽이 '원문'이고 자동 요미가나가 보인다
    const [outBox, rawBox] = await Promise.all([page.locator(".raw-olines").boundingBox(), ta.boundingBox()]);
    expect(outBox!.x).toBeLessThan(rawBox!.x);
    await expect(page.locator(".raw-olines .seg.auto", { hasText: "天気" }).locator("rt")).toHaveText("てんき");

    // 괄호 읽기를 넣으면 변환 버튼이 나타나고, 누르면 ＜＞로 바뀌어 미리보기에 루비가 보인다
    await ta.fill("# 今日の天気\n今日（こんにち）は良い天気です。\n｜明日＜あした＞は雨が降るでしょう。\n");
    const conv = page.getByRole("button", { name: /괄호 읽기 → ＜＞/ });
    await expect(conv).toBeVisible();
    await conv.click();
    await expect(page.locator(".raw-olines ruby").first()).toHaveText("今日こんにち");
    await expect(page.locator(".raw-olines .seg.auto", { hasText: "天気" }).locator("rt")).toHaveText("てんき");

    // 긴 원문에서 왼쪽 줄번호를 클릭하면 오른쪽 textarea가 해당 줄을 가운데로 스크롤·선택한다
    const many = Array.from({ length: 60 }, (_, i) => (i === 0 ? "# 今日の天気" : `行${i + 1}の天気です。`)).join("\n");
    await ta.fill(many);
    const btn40 = page.locator('.raw-olines .ol-ln[data-ol-line="40"]');
    await expect(btn40).toBeVisible();
    await btn40.click();
    await expect(page.locator(".raw-ta-wrap .ta-gutter .gl.active")).toHaveText("40");
    const jump = await ta.evaluate((el) => {
      const t = el as HTMLTextAreaElement;
      return {
        scrollTop: t.scrollTop,
        selected: t.value.slice(t.selectionStart, t.selectionEnd),
      };
    });
    expect(jump.scrollTop).toBeGreaterThan(0);
    expect(jump.selected).toBe("行40の天気です。");

    // 다시 짧은 본문으로 채우고 저장 검증
    await ta.fill("# 今日の天気\n今日＜こんにち＞は良い天気です。\n｜明日＜あした＞は雨が降るでしょう。\n");
    await page.locator(".raw-editor .raw-save").click();
    await expect(page.locator(".vocab-toast")).toContainText("원문을 저장했습니다");
    await expect(page.locator('.rline[data-line="0"] .seg.file', { hasText: "今日" }).locator("rt")).toHaveText("こんにち");
  } finally {
    const cur = (await (await request.get(`/api/text-raw?id=${encodeURIComponent(ID)}`)).json()) as { sha1: string };
    await request.put(`/api/text-raw?id=${encodeURIComponent(ID)}`, { data: { sha1: cur.sha1, raw: orig.raw } });
  }
});
