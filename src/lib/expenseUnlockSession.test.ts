import { describe, expect, it } from "vitest";
import { clearExpenseUnlockSession, createExpenseUnlockSession, expenseUnlockKey, expenseUnlockPrefix } from "./expenseUnlockSession";

class MemorySessionStorage {
  private values = new Map<string, string>();
  get length() { return this.values.size; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}
const scope = (backend = "https://recovery.supabase.co", user = "owner-a", store = "same-store") => expenseUnlockKey(backend, user, store)!;

describe("expense unlock identity", () => {
  it("separates projects, users and stores even when the migrated store id is reused", () => {
    expect(new Set([scope(), scope("https://original.supabase.co"), scope(undefined, "owner-b"), scope(undefined, undefined, "other-store")]).size).toBe(4);
    expect(scope("https://RECOVERY.supabase.co/")).toBe(scope());
    expect(scope(undefined, "a:b", "c")).not.toBe(scope(undefined, "a", "b:c"));
  });

  it("refuses incomplete and invalid backend identities", () => {
    expect(expenseUnlockKey(undefined, "owner", "store")).toBeNull();
    expect(expenseUnlockKey("https://recovery.supabase.co", "", "store")).toBeNull();
    expect(expenseUnlockKey("https://recovery.supabase.co", "owner", " ")).toBeNull();
    expect(expenseUnlockKey("not-a-url", "owner", "store")).toBeNull();
    expect(expenseUnlockKey("file:///tmp/db", "owner", "store")).toBeNull();
    expect(expenseUnlockKey("https://user:password@example.com", "owner", "store")).toBeNull();
  });

  it("never restores the legacy store-only value and preserves unrelated tab data", () => {
    const storage = new MemorySessionStorage();
    storage.setItem(`${expenseUnlockPrefix}same-store`, "1");
    storage.setItem("unrelated", "keep");
    expect(createExpenseUnlockSession(scope(), storage).restore(true)).toBe(false);
    expect(storage.getItem(`${expenseUnlockPrefix}same-store`)).toBeNull();
    expect(storage.getItem("unrelated")).toBe("keep");
  });

  it("restores only the same scope after the server confirms a configured lock", () => {
    const storage = new MemorySessionStorage();
    const first = createExpenseUnlockSession(scope(), storage);
    expect(first.unlock()).toBe(true);
    first.dispose();
    const revisit = createExpenseUnlockSession(scope(), storage);
    expect(revisit.restore(false)).toBe(false);
    expect(revisit.restore(true)).toBe(true);
    revisit.lock();
    expect(createExpenseUnlockSession(scope(), storage).restore(true)).toBe(false);
  });

  it.each([
    ["project", scope("https://other.supabase.co")],
    ["account", scope(undefined, "owner-b")],
    ["store", scope(undefined, undefined, "other-store")],
  ])("locks on %s change and does not restore the original scope when returning", (_, otherKey) => {
    const storage = new MemorySessionStorage();
    const original = createExpenseUnlockSession(scope(), storage);
    original.unlock();
    const other = createExpenseUnlockSession(otherKey, storage);
    expect(other.restore(true)).toBe(false);
    expect(original.restore(true)).toBe(false);
    expect(original.unlock()).toBe(false); // A late password response cannot restore the old scope.
    other.unlock();
    expect(createExpenseUnlockSession(scope(), storage).restore(true)).toBe(false);
  });

  it("ignores completion after unmount and clears remembered access on auth events", () => {
    const storage = new MemorySessionStorage();
    const original = createExpenseUnlockSession(scope(), storage);
    original.dispose();
    expect(original.unlock()).toBe(false);
    const current = createExpenseUnlockSession(scope(), storage);
    current.unlock();
    clearExpenseUnlockSession(storage);
    expect(current.unlock()).toBe(false);
    expect(current.restore(true)).toBe(false);
    expect(createExpenseUnlockSession(scope(), storage).restore(true)).toBe(false);
  });

  it("keeps a blocked tab store usable in memory and invalidates pending work on logout", () => {
    const storage = new MemorySessionStorage();
    storage.getItem = () => { throw new Error("blocked"); };
    storage.setItem = () => { throw new Error("blocked"); };
    const session = createExpenseUnlockSession(scope(), storage);
    expect(session.restore(true)).toBe(false);
    expect(session.unlock()).toBe(true);
    expect(() => clearExpenseUnlockSession(storage)).not.toThrow();
    expect(session.unlock()).toBe(false);
    expect(createExpenseUnlockSession(scope(), storage).restore(true)).toBe(false);
  });

  it("does not persist an unlock when the browser denies writing", () => {
    const storage = new MemorySessionStorage();
    const session = createExpenseUnlockSession(scope(), storage);
    storage.setItem = () => { throw new Error("quota"); };
    expect(session.unlock()).toBe(true);
    expect(createExpenseUnlockSession(scope(), storage).restore(true)).toBe(false);
  });
});
