import { beforeEach, describe, expect, it, vi } from "vitest";
import { getStoreAccess } from "./client";
import { StoreAccessDeniedError } from "./authErrors";

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), maybeSingle: vi.fn(), from: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ auth: { getUser: mocks.getUser }, from: mocks.from }) }));

describe("store access verification", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://auth-test.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test-public-key");
    vi.clearAllMocks();
    const query = { select: () => query, eq: () => query, limit: () => query, maybeSingle: mocks.maybeSingle };
    mocks.from.mockReturnValue(query);
    mocks.getUser.mockResolvedValue({ data: { user: { id: "user-a" } }, error: null });
  });
  it("preserves getUser failures and never queries membership as anonymous", async () => {
    const error = { name: "AuthRetryableFetchError", message: "Failed to fetch" };
    mocks.getUser.mockResolvedValue({ data: { user: null }, error });
    await expect(getStoreAccess()).rejects.toBe(error);
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it("distinguishes transient membership failure from confirmed absence and permits retry", async () => {
    const error = { message: "Failed to fetch" };
    mocks.maybeSingle.mockResolvedValueOnce({ data: null, error }).mockResolvedValueOnce({ data: { store_id: "store-a", role: "owner", stores: { name: "Test" } }, error: null });
    await expect(getStoreAccess()).rejects.toBe(error);
    await expect(getStoreAccess()).resolves.toEqual({ userId: "user-a", storeId: "store-a", role: "owner", storeName: "Test" });
  });
  it("identifies access denial only after a successful empty membership lookup", async () => {
    mocks.maybeSingle.mockResolvedValue({ data: null, error: null });
    await expect(getStoreAccess()).rejects.toBeInstanceOf(StoreAccessDeniedError);
  });
});
