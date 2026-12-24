import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e", testMatch: "auth-recovery.spec.ts", timeout: 60000,
  use: { baseURL: "http://localhost:3107", headless: true, launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : undefined }, reporter: "list",
  webServer: {
    command: "npm run dev -- --webpack --hostname 127.0.0.1 --port 3107", url: "http://localhost:3107", reuseExistingServer: false, timeout: 120000,
    env: { NEXT_PUBLIC_SUPABASE_URL: "https://auth-recovery-test.supabase.co", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "test-public-key" },
  },
});
