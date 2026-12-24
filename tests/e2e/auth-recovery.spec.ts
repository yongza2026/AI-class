import { expect, test, type Page, type Route } from "@playwright/test";

const user = { id: "00000000-0000-4000-8000-000000000001", aud: "authenticated", role: "authenticated", email: "owner@example.test", email_confirmed_at: "2026-12-01T00:00:00Z", app_metadata: {}, user_metadata: {}, created_at: "2026-12-01T00:00:00Z" };
const token = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url") + "." + Buffer.from(JSON.stringify({ sub: user.id, exp: Math.floor(Date.now()/1000)+3600 })).toString("base64url") + ".test";
const session = { access_token: token, refresh_token: "test-refresh", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now()/1000)+3600, user };
const reply = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

test.beforeEach(async ({ page }) => {
  await page.route("https://*.supabase.co/**", async route => {
    await route.abort("blockedbyclient");
    throw new Error("A Supabase request escaped the isolated auth mock.");
  });
});

async function credentials(page: Page) {
  await page.getByLabel("이메일", { exact: true }).fill(user.email);
  await page.getByLabel("비밀번호", { exact: true }).fill("test-only-password");
}

test("로그인 실패와 권한 조회 연결 장애를 재시도하고 실제 자료를 쓰지 않는다", async ({ page }) => {
  let failLogin = true;
  let failMembership = true;
  let businessWrites = 0;
  await page.route("https://auth-recovery-test.supabase.co/**", async route => {
    const request = route.request(); const url = new URL(request.url());
    if (url.pathname.includes("/rest/") && request.method() !== "GET") businessWrites++;
    if (url.pathname.endsWith("/token")) return failLogin ? route.abort("failed") : reply(route, session);
    if (url.pathname.endsWith("/user")) return reply(route, user);
    if (url.pathname.endsWith("/store_members")) return failMembership ? reply(route, { message: "Failed to fetch" }, 503) : reply(route, { store_id: "test-store", role: "owner", stores: { name: "Test" } });
    if (url.pathname.endsWith("/store_datasets")) return reply(route, null);
    throw new Error(`Unexpected mocked endpoint: ${request.method()} ${url.pathname}`);
  });
  await page.goto("/"); await credentials(page);
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("인증 서버에 연결하지 못했습니다");
  await expect(page.getByRole("button", { name: "로그인", exact: true })).toBeEnabled();
  await expect(page.getByLabel("비밀번호", { exact: true })).toHaveValue("test-only-password");
  failLogin = false;
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await expect(page.getByRole("heading", { name: "연결 상태를 다시 확인해 주세요" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "매장 접근 권한이 없습니다" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "관리자에게 가입 요청" })).toHaveCount(0);
  failMembership = false;
  await page.getByRole("button", { name: "연결 다시 확인" }).click();
  await expect(page.getByRole("heading", { name: "첫 품목부터 시작하세요" })).toBeVisible();
  expect(businessWrites).toBe(0);
});

test("회원가입과 비밀번호 재설정 실패 뒤 입력을 유지하고 인증 메일로 안내한다", async ({ page }) => {
  let failSignup = true;
  let failReset = true;
  const redirects: string[] = [];
  let businessRequests = 0;
  await page.route("https://auth-recovery-test.supabase.co/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname.includes("/rest/")) businessRequests++;
    if (url.pathname.endsWith("/signup")) {
      redirects.push(url.searchParams.get("redirect_to") ?? "");
      return failSignup ? route.abort("failed") : reply(route, { ...user, email_confirmed_at: undefined });
    }
    if (url.pathname.endsWith("/recover")) {
      redirects.push(url.searchParams.get("redirect_to") ?? "");
      return failReset ? route.abort("failed") : reply(route, {});
    }
    throw new Error(`Unexpected mocked endpoint: ${url.pathname}`);
  });
  await page.goto("/");
  await page.getByRole("button", { name: "처음 사용하는 매장 계정 만들기" }).click();
  await expect(page.getByText("계정을 만들어도 관리자 권한은 부여되지 않습니다.", { exact: false })).toBeVisible();
  await credentials(page);
  await page.getByRole("button", { name: "계정 만들기", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("인증 서버에 연결하지 못했습니다");
  await expect(page.getByRole("button", { name: "계정 만들기", exact: true })).toBeEnabled();
  failSignup = false;
  await page.getByRole("button", { name: "계정 만들기", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("메일의 인증 링크를 누른 뒤 로그인");
  await expect(page.getByRole("heading", { name: "오늘의 운영을 시작하세요" })).toBeVisible();
  await page.getByRole("button", { name: "비밀번호를 잊으셨나요?" }).click();
  await expect(page.getByRole("status")).toContainText("인증 서버에 연결하지 못했습니다");
  await expect(page.getByRole("button", { name: "비밀번호를 잊으셨나요?" })).toBeEnabled();
  failReset = false;
  await page.getByRole("button", { name: "비밀번호를 잊으셨나요?" }).click();
  await expect(page.getByRole("status")).toContainText("등록된 이메일이면");
  expect(redirects).toEqual(Array(4).fill("http://localhost:3107"));
  expect(businessRequests).toBe(0);
});

test("기존 세션 확인 실패는 로그아웃이나 권한 없음으로 오인하지 않는다", async ({ page }) => {
  let failUser = true;
  let membershipRequests = 0;
  await page.addInitScript(value => localStorage.setItem("sb-auth-recovery-test-auth-token", JSON.stringify(value)), session);
  await page.route("https://auth-recovery-test.supabase.co/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/user")) return failUser ? reply(route, { message: "service unavailable" }, 503) : reply(route, user);
    if (url.pathname.endsWith("/store_members")) { membershipRequests++; return reply(route, null); }
    if (url.pathname.endsWith("/access_requests")) return reply(route, null);
    throw new Error(`Unexpected mocked endpoint: ${url.pathname}`);
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "연결 상태를 다시 확인해 주세요" })).toBeVisible();
  expect(membershipRequests).toBe(0);
  await expect(page.getByRole("heading", { name: "오늘의 운영을 시작하세요" })).toHaveCount(0);
  failUser = false;
  await page.getByRole("button", { name: "연결 다시 확인" }).click();
  await expect(page.getByRole("heading", { name: "매장 접근 권한이 없습니다" })).toBeVisible();
  await expect(page.getByRole("button", { name: "관리자에게 가입 요청" })).toBeVisible();
  expect(membershipRequests).toBeGreaterThan(0);
});
