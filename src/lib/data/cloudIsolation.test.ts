import "fake-indexeddb/auto";
import Dexie from "dexie";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyDataset } from "./migration";
import type { CafeDataset } from "./types";

const state = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://ftqhajnbyibdxfhtuokd.supabase.co";
  return {
    role: "owner" as "owner" | "editor" | "viewer", storeId: "store-a", userId: "user-a",
    data: null as CafeDataset | null, error: null as { message: string } | null,
    recordReads: 0, authReads: 0, writes: 0,
    delay: null as Promise<void> | null, authDelay: null as Promise<void> | null,
  };
});
vi.mock("../supabase/client", () => ({
  cloudConfigured: () => true,
  getStoreAccess: async () => {
    state.authReads += 1;
    const access = { userId: state.userId, storeId: state.storeId, role: state.role };
    if (state.authDelay) await state.authDelay;
    return access;
  },
  getSupabase: () => ({
    rpc: async () => { state.writes += 1; return { error: null }; },
    from: (table: string) => {
      if (!["store_datasets", "store_records"].includes(table)) throw new Error(`Unexpected table ${table}`);
      const query = {
        select: () => query, eq: () => query, order: () => query,
        maybeSingle: async () => ({ data: state.data ? { meta: state.data.meta } : null, error: state.error }),
        range: async () => {
          state.recordReads += 1;
          const rows = Object.entries(state.data ?? {}).filter(([key]) => key !== "meta").flatMap(([collection, rows]) => (rows as CafeDataset["sales"]).map(payload => ({ collection, payload })));
          if (state.delay) await state.delay;
          return { data: rows, error: null };
        },
        upsert: async () => { state.writes += 1; return { error: null }; },
        delete: () => { state.writes += 1; return query; },
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(resolve),
      };
      return query;
    },
  }),
}));

import { clearDatasetSessionCache, clearSampleDataset, databaseNameForBackend, db, deleteRecord, readDataset, replaceDataset, saveRecord } from "./database";

const legacy = new Dexie("cafe-operations");
legacy.version(1).stores({ meta: "id", expenses: "expenseId" });
const originalMeta = { id: "current", datasetId: "original-data", cloudStoreId: "old-project-store" };
const originalExpense = { expenseId: "original-expense", amount: 123 };

async function expectOriginalIntact() {
  expect(await legacy.table("meta").get("current")).toEqual(originalMeta);
  expect(await legacy.table("expenses").toArray()).toEqual([originalExpense]);
}

beforeEach(async () => {
  clearDatasetSessionCache();
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://ftqhajnbyibdxfhtuokd.supabase.co";
  state.role = "owner"; state.storeId = "store-a"; state.userId = "user-a";
  state.recordReads = 0; state.authReads = 0; state.writes = 0; state.error = null; state.delay = null; state.authDelay = null;
  state.data = { ...emptyDataset("2026-12-24"), expenses: [{ expenseId: "expense", date: "2026-12-24", category: "임차료", amount: 100, recognition: "발생" }], auditLog: [{ auditId: "cost-audit", table: "expenses" }, { auditId: "item-audit", table: "materials" }] };
  await legacy.table("meta").put(originalMeta);
  await legacy.table("expenses").put(originalExpense);
  await db.transaction("rw", db.tables, async () => { await Promise.all(db.tables.map(table => table.clear())); });
});

describe("백엔드 전환과 원래 기기 자료 보존", () => {
  it("새 backend는 원본 및 다른 backend와 분리된 이름을 사용한다", () => {
    expect(db.name).toBe("cafe-operations:cloud:https%3A%2F%2Fftqhajnbyibdxfhtuokd.supabase.co");
    expect(databaseNameForBackend(undefined)).toBe("cafe-operations");
    expect(databaseNameForBackend("https://other-project.supabase.co")).not.toBe(db.name);
    expect(databaseNameForBackend("invalid url")).not.toBe("cafe-operations");
  });
  it("신규 backend가 비어 있어도 기존 자료와 새 namespace의 자료를 지우지 않는다", async () => {
    await db.expenses.put({ expenseId: "namespace-preserve", amount: 200 });
    state.data = null;
    expect(await readDataset()).toBeNull();
    await expectOriginalIntact();
    expect(await db.expenses.count()).toBe(1);
  });
  it("서버 오류를 빈 자료로 처리하지 않고 보존한 뒤 재시도할 수 있다", async () => {
    state.error = { message: "network unavailable" };
    await expect(readDataset()).rejects.toThrow("network unavailable");
    await expectOriginalIntact();
    state.error = null;
    expect((await readDataset())?.expenses).toHaveLength(1);
  });
  it("공용 자료 조회는 새 디스크 사본을 만들지 않는다", async () => {
    expect((await readDataset())?.expenses).toHaveLength(1);
    await expectOriginalIntact();
    expect(await db.meta.count()).toBe(0);
    expect(await db.expenses.count()).toBe(0);
  });
  it("공용 저장·삭제·전체 교체·샘플 삭제·로그아웃은 원래 IndexedDB를 수정하지 않는다", async () => {
    await saveRecord("materials", { materialId: "new" });
    await deleteRecord("materials", "new");
    await replaceDataset(state.data!);
    await clearSampleDataset();
    clearDatasetSessionCache();
    await expectOriginalIntact();
    expect(state.writes).toBe(4);
    expect(await db.meta.count()).toBe(0);
    expect(await db.expenses.count()).toBe(0);
  });
});

describe("프로젝트·계정·매장·역할별 메모리 조회 경계", () => {
  it("같은 scope의 동시 조회는 한 번만 서버에서 읽는다", async () => {
    const [a, b] = await Promise.all([readDataset(), readDataset()]);
    expect(a).toBe(b);
    await readDataset();
    expect(state.recordReads).toBe(1);
  });
  it.each(["user", "store", "project"])("%s가 바뀌면 이전 캐시를 재사용하지 않는다", async field => {
    await readDataset();
    if (field === "user") state.userId = "user-b";
    if (field === "store") state.storeId = "store-b";
    if (field === "project") process.env.NEXT_PUBLIC_SUPABASE_URL = "https://another-project.supabase.co";
    state.data = { ...emptyDataset("2026-12-24"), expenses: [] };
    expect((await readDataset())?.expenses).toEqual([]);
    expect(state.recordReads).toBe(2);
  });
  it("같은 계정의 역할 변경 시 비용과 관련 감사기록이 캐시에서 재노출되지 않는다", async () => {
    expect((await readDataset())?.expenses).toHaveLength(1);
    state.role = "viewer";
    const restricted = await readDataset();
    expect(restricted?.expenses).toEqual([]);
    expect(restricted?.monthlyExpensePlan).toEqual([]);
    expect(restricted?.auditLog).toEqual([{ auditId: "item-audit", table: "materials" }]);
    expect(state.recordReads).toBe(2);
  });
  it("로그아웃 전에 시작된 응답은 완료되어도 결과와 캐시에 나타나지 않는다", async () => {
    let release!: () => void;
    state.delay = new Promise<void>(resolve => { release = resolve; });
    const pending = readDataset();
    const rejection = expect(pending).rejects.toThrow("상태가 변경");
    await vi.waitFor(() => expect(state.recordReads).toBe(1));
    clearDatasetSessionCache();
    state.delay = null; state.userId = "user-b"; state.role = "viewer";
    const next = await readDataset();
    release();
    await rejection;
    expect(next?.expenses).toEqual([]);
    expect((await readDataset())?.expenses).toEqual([]);
    expect(state.recordReads).toBe(2);
  });
  it("같은 매장의 계정 전환은 진행 중인 이전 조회도 공유하지 않는다", async () => {
    let release!: () => void;
    state.delay = new Promise<void>(resolve => { release = resolve; });
    const pending = readDataset();
    const rejection = expect(pending).rejects.toThrow("상태가 변경");
    await vi.waitFor(() => expect(state.recordReads).toBe(1));
    state.delay = null; state.userId = "user-b";
    state.data = { ...emptyDataset("2026-12-24"), expenses: [] };
    expect((await readDataset())?.expenses).toEqual([]);
    release();
    await rejection;
    expect((await readDataset())?.expenses).toEqual([]);
    expect(state.recordReads).toBe(2);
  });
  it("인증 확인 도중 로그아웃한 요청도 이전 scope를 다시 활성화하지 않는다", async () => {
    let release!: () => void;
    state.authDelay = new Promise<void>(resolve => { release = resolve; });
    const pending = readDataset();
    const rejection = expect(pending).rejects.toThrow("상태가 변경");
    await vi.waitFor(() => expect(state.authReads).toBe(1));
    clearDatasetSessionCache();
    release();
    await rejection;
    expect(state.recordReads).toBe(0);
  });
});

afterAll(async () => {
  clearDatasetSessionCache();
  await db.delete(); await legacy.delete();
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
});
