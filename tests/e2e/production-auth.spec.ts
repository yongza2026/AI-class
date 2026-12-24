import { expect, test } from "@playwright/test";

test("처음 방문한 사용자는 로그인 화면을 먼저 본다", async ({ browser }) => {
  const productionUrl = process.env.PRODUCTION_AUTH_TEST_URL;
  test.skip(!productionUrl, "운영 홈페이지 주소가 있을 때만 실행합니다.");

  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(productionUrl!);

  await expect(page.getByRole("heading", { name: "오늘의 운영을 시작하세요", exact: true })).toBeVisible();
  await expect(page.getByText("승인된 계정으로 매장 자료를 함께 관리하세요.", { exact: false })).toBeVisible();
  await expect(page.getByRole("heading", { name: "오늘의 운영", exact: true })).not.toBeVisible();
  await context.close();
});
