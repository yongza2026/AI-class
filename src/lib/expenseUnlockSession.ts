// This is a tab-local convenience lock. Server-side owner permissions remain authoritative.
export const expenseUnlockPrefix = "poco-expense-unlocked:";
const activeScopeKey = `${expenseUnlockPrefix}active-scope`;
let unlockGeneration = 0;
type SessionStorage = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;

export function expenseUnlockKey(backendUrl: string | undefined, userId: string | undefined, storeId: string | undefined): string | null {
  if (!backendUrl || !userId?.trim() || !storeId?.trim()) return null;
  try {
    const url = new URL(backendUrl);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return null;
    return `${expenseUnlockPrefix}v2:${encodeURIComponent(JSON.stringify([url.origin, userId, storeId]))}`;
  } catch { return null; }
}

export function expenseUnlockStorage(): SessionStorage | null {
  try { return typeof window === "undefined" ? null : window.sessionStorage; }
  catch { return null; }
}

export function clearExpenseUnlockSession(storage: SessionStorage | null = expenseUnlockStorage()): void {
  ++unlockGeneration;
  if (!storage) return;
  try {
    for (let index = storage.length - 1; index >= 0; index -= 1) {
      const key = storage.key(index);
      if (key?.startsWith(expenseUnlockPrefix)) storage.removeItem(key);
    }
  } catch { /* A blocked browser store must not prevent logout or in-memory locking. */ }
}

export function createExpenseUnlockSession(key: string, storage: SessionStorage | null = expenseUnlockStorage()) {
  let active = true;
  let remembered = false;
  let usableStorage = storage;
  try {
    if (storage?.getItem(activeScopeKey) !== key) {
      clearExpenseUnlockSession(storage);
      storage?.setItem(activeScopeKey, key);
    } else remembered = storage.getItem(key) === "1";
  } catch { usableStorage = null; }
  const generation = unlockGeneration;

  const isCurrent = () => {
    if (!active || generation !== unlockGeneration) return false;
    try { return !usableStorage || usableStorage.getItem(activeScopeKey) === key; }
    catch { return false; }
  };
  return {
    restore(configured: boolean): boolean { return configured && remembered && isCurrent(); },
    unlock(): boolean {
      if (!isCurrent()) return false;
      try { usableStorage?.setItem(key, "1"); } catch { /* Keep this mounted view unlocked only. */ }
      remembered = true;
      return true;
    },
    lock(): void {
      remembered = false;
      try { usableStorage?.removeItem(key); } catch { /* The component still locks immediately. */ }
    },
    dispose(): void { active = false; },
  };
}
