import { validateExpense } from "../expenseWorkspace";
import Dexie, { type Table } from "dexie";
import type { CafeDataset, DataRow, DatasetSummary, DatasetTable } from "./types";
import { summarize } from "./schema";
import { cloudConfigured, getStoreAccess, getSupabase } from "../supabase/client";

type StoreRole = "owner" | "editor" | "viewer";

type MetaRecord = CafeDataset["meta"] & { id: "current"; cloudStoreId?: string };

/** A backend change must never open or clear the original local database. */
export function databaseNameForBackend(url: string | undefined): string {
  if (!url) return "cafe-operations";
  try {
    const backend = new URL(url);
    if (!['http:', 'https:'].includes(backend.protocol)) throw new Error('Invalid backend');
    return `cafe-operations:cloud:${encodeURIComponent(backend.origin)}`;
  } catch {
    // An invalid cloud configuration must not fall back to the original data.
    return "cafe-operations:cloud:invalid-backend";
  }
}

class CafeDatabase extends Dexie {
  meta!: Table<MetaRecord, string>;
  suppliers!: Table<DataRow, string>;
  materials!: Table<DataRow, string>;
  menus!: Table<DataRow, string>;
  recipes!: Table<DataRow, [string, string, string]>;
  priceHistory!: Table<DataRow, [string, string]>;
  calendar!: Table<DataRow, string>;
  sales!: Table<DataRow, string>;
  openingInventory!: Table<DataRow, string>;
  inventoryEvents!: Table<DataRow, string>;
  expenses!: Table<DataRow, string>;
  monthlyExpensePlan!: Table<DataRow, [string, string]>;
  settings!: Table<DataRow, string>;
  purchaseLots!: Table<DataRow, string>;
  productionBatches!: Table<DataRow, string>;
  bottleStates!: Table<DataRow, string>;
  auditLog!: Table<DataRow, string>;

  constructor() {
    super(databaseNameForBackend(process.env.NEXT_PUBLIC_SUPABASE_URL));
    this.version(1).stores({
      meta: "id",
      suppliers: "supplierId",
      materials: "materialId,supplierId",
      menus: "menuId,name",
      recipes: "[recipeVersion+menuId+materialId],menuId,materialId",
      priceHistory: "[materialId+effectiveDate],materialId,effectiveDate",
      calendar: "date,isOpen,recordComplete",
      sales: "saleId,date,menuId,channel,[date+menuId+channel]",
      openingInventory: "materialId,date",
      inventoryEvents: "eventId,date,materialId,eventType",
      expenses: "expenseId,date,category",
      monthlyExpensePlan: "[month+category],month,category",
      settings: "key",
    });
    this.version(2).stores({
      meta: "id", suppliers: "supplierId", materials: "materialId,supplierId,category,active",
      menus: "menuId,name", recipes: "[recipeVersion+menuId+materialId],menuId,materialId",
      priceHistory: "[materialId+effectiveDate],materialId,effectiveDate", calendar: "date,isOpen,recordComplete",
      sales: "saleId,date,menuId,channel,[date+menuId+channel]", openingInventory: "materialId,date",
      inventoryEvents: "eventId,date,materialId,eventType,sourceType,sourceId", expenses: "expenseId,date,category",
      monthlyExpensePlan: "[month+category],month,category", settings: "key",
      purchaseLots: "lotId,date,materialId,supplierId,status,purchaseId",
      productionBatches: "batchId,productionDate,outputMaterialId,status,expiryDate",
      bottleStates: "bottleId,materialId,status,openedAt,location",
      auditLog: "auditId,occurredAt,table,recordId,action",
    });
  }
}

export const db = new CafeDatabase();

const tableNames: DatasetTable[] = ["suppliers", "materials", "menus", "recipes", "priceHistory", "calendar", "sales", "openingInventory", "inventoryEvents", "expenses", "monthlyExpensePlan", "settings", "purchaseLots", "productionBatches", "bottleStates", "auditLog"];
let cloudCache: { scope: string; data: CafeDataset } | null = null;
let cloudReadPromise: Promise<CafeDataset | null> | null = null;
let cloudScope = "";
let cloudGeneration = 0;

function assertCanWrite(role: StoreRole, table?: DatasetTable): void {
  if (role === "viewer") throw new Error("조회 전용 계정은 기록을 변경할 수 없습니다.");
  if (table && ["expenses", "monthlyExpensePlan"].includes(table) && role !== "owner") {
    throw new Error("관리자만 운영비용을 변경할 수 있습니다.");
  }
}

function visibleDataset(data: CafeDataset, role: StoreRole): CafeDataset {
  if (role === "owner") return data;
  return {
    ...data, expenses: [], monthlyExpensePlan: [],
    auditLog: data.auditLog.filter(row => row.table !== "expenses" && row.table !== "monthlyExpensePlan"),
  };
}

const recordKeys: Record<DatasetTable, string[]> = {
  suppliers: ["supplierId"], materials: ["materialId"], menus: ["menuId"], recipes: ["recipeVersion", "menuId", "materialId"],
  priceHistory: ["materialId", "effectiveDate"], calendar: ["date"], sales: ["saleId"], openingInventory: ["materialId", "date"],
  inventoryEvents: ["eventId"], expenses: ["expenseId"], monthlyExpensePlan: ["month", "category"], settings: ["key"],
  purchaseLots: ["lotId"], productionBatches: ["batchId"], bottleStates: ["bottleId"], auditLog: ["auditId"],
};

function recordKey(table: DatasetTable, row: DataRow): string {
  const values = recordKeys[table].map((name) => String(row[name] ?? ""));
  if (values.some((value) => !value)) throw new Error(`${table} 자료의 식별값이 없습니다.`);
  return values.join("|");
}

async function replaceLocalDataset(data: CafeDataset, cloudStoreId?: string): Promise<void> {
  const stores = [db.meta, ...tableNames.map((name) => db.table(name))];
  await db.transaction("rw", stores, async () => {
    await Promise.all(stores.map((table) => table.clear()));
    await db.meta.put({ id: "current", ...data.meta, cloudStoreId });
    for (const name of tableNames) if (data[name].length) await db.table(name).bulkAdd(data[name]);
  });
}

export async function replaceDataset(data: CafeDataset): Promise<void> {
  if (cloudConfigured()) {
    const { role } = await getStoreAccess();
    assertCanWrite(role);
    const records = tableNames.flatMap((table) => data[table].map((row) => ({ collection: table, record_key: recordKey(table, row), payload: row })));
    const { error } = await getSupabase().rpc("replace_store_dataset", { p_meta: data.meta, p_records: records });
    if (error) throw new Error(`공용 자료를 교체하지 못했습니다: ${error.message}`);
    clearDatasetSessionCache();
    return;
  }
  await replaceLocalDataset(data);
}

export async function clearSampleDataset(): Promise<void> {
  if (cloudConfigured()) {
    const { role } = await getStoreAccess();
    if (role !== "owner") throw new Error("관리자만 샘플 자료를 삭제할 수 있습니다.");
    const { error } = await getSupabase().rpc("clear_sample_dataset");
    if (error) throw new Error(`샘플 자료를 삭제하지 못했습니다: ${error.message}`);
    clearDatasetSessionCache();
    return;
  }
  const meta = await db.meta.get("current");
  if (!meta || !meta.dataClass.includes("샘플")) {
    throw new Error("가상 샘플 자료만 이 기능으로 삭제할 수 있습니다.");
  }
  const stores = [db.meta, ...tableNames.map((name) => db.table(name))];
  await db.transaction("rw", stores, async () => {
    await Promise.all(stores.map((table) => table.clear()));
  });
}

export async function readDataset(): Promise<CafeDataset | null> {
  if (cloudConfigured()) {
    const requestedGeneration = cloudGeneration;
    const { userId, storeId, role } = await getStoreAccess();
    if (requestedGeneration !== cloudGeneration) {
      throw new Error("로그인 또는 자료 상태가 변경되었습니다. 다시 불러와 주세요.");
    }
    const project = databaseNameForBackend(process.env.NEXT_PUBLIC_SUPABASE_URL);
    const scope = JSON.stringify([project, userId, storeId, role]);
    if (cloudScope && scope !== cloudScope) clearDatasetSessionCache();
    cloudScope = scope;
    if (cloudCache?.scope === scope) return cloudCache.data;
    if (cloudReadPromise) return cloudReadPromise;
    const generation = cloudGeneration;
    cloudReadPromise = readCloudDataset(storeId, role, scope, generation).finally(() => {
      if (cloudGeneration === generation && cloudScope === scope) cloudReadPromise = null;
    });
    return cloudReadPromise;
  }
  const meta = await db.meta.get("current");
  if (!meta) return null;
  const cleanMeta = Object.fromEntries(Object.entries(meta).filter(([key]) => key !== "id" && key !== "cloudStoreId")) as CafeDataset["meta"];
  const entries = await Promise.all(tableNames.map(async (name) => [name, await db.table(name).toArray()] as const));
  return { meta: cleanMeta, ...Object.fromEntries(entries) } as CafeDataset;
}

export async function readSummary(): Promise<DatasetSummary | null> {
  const data = await readDataset();
  return data ? summarize(data) : null;
}

export async function storageAvailable(): Promise<boolean> {
  if (cloudConfigured()) return true;
  if (typeof indexedDB === "undefined") return false;
  try { await db.open(); return true; } catch { return false; }
}

export async function saveRecord(table: DatasetTable, row: DataRow): Promise<void> {
  if (cloudConfigured()) {
    const { storeId, role } = await getStoreAccess();
    assertCanWrite(role, table);
    const { error } = await getSupabase().from("store_records").upsert({ store_id: storeId, collection: table, record_key: recordKey(table, row), payload: row });
    if (error) throw new Error(`공용 기록을 저장하지 못했습니다: ${error.message}`);
    clearDatasetSessionCache();
    return;
  }
  await db.table(table).put(row);
}

export async function deleteRecord(table: DatasetTable, id: string): Promise<void> {
  if (cloudConfigured()) {
    const { storeId, role } = await getStoreAccess();
    assertCanWrite(role, table);
    const { error } = await getSupabase().from("store_records").delete().eq("store_id", storeId).eq("collection", table).eq("record_key", id);
    if (error) throw new Error(`공용 기록을 삭제하지 못했습니다: ${error.message}`);
    clearDatasetSessionCache();
    return;
  }
  await db.table(table).delete(id);
}

async function readCloudDataset(storeId: string, role: StoreRole, scope: string, generation: number): Promise<CafeDataset | null> {
  const assertCurrent = () => {
    if (generation !== cloudGeneration || cloudScope !== scope) {
      throw new Error("로그인 또는 자료 상태가 변경되었습니다. 다시 불러와 주세요.");
    }
  };
  const supabase = getSupabase();
  const { data: dataset, error: metaError } = await supabase.from("store_datasets").select("meta").eq("store_id", storeId).maybeSingle();
  if (metaError) throw new Error(`공용 자료를 읽지 못했습니다: ${metaError.message}`);
  assertCurrent();
  if (!dataset) {
    cloudCache = null;
    return null;
  }
  const rows: { collection: DatasetTable; payload: DataRow }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("store_records").select("collection,payload").eq("store_id", storeId).order("collection").order("record_key").range(from, from + 999);
    if (error) throw new Error(`공용 기록을 읽지 못했습니다: ${error.message}`);
    assertCurrent();
    rows.push(...((data ?? []) as typeof rows));
    if (!data || data.length < 1000) break;
  }
  const collections = {} as Record<DatasetTable, DataRow[]>;
  for (const name of tableNames) collections[name] = [];
  for (const row of rows) if (tableNames.includes(row.collection)) collections[row.collection].push(row.payload);
  const remote = visibleDataset({ meta: dataset.meta, ...collections } as CafeDataset, role);
  assertCurrent();
  cloudCache = { scope, data: remote };
  return remote;
}

export function clearDatasetSessionCache(): void {
  cloudGeneration += 1;
  cloudScope = "";
  cloudCache = null;
  cloudReadPromise = null;
}

/** Insert one reviewed batch atomically. Stable IDs make retries idempotent. */
export async function saveExpenseBatch(rows: DataRow[]): Promise<void> {
  if (!rows.length || rows.length > 500) throw new Error("비용은 한 번에 1~500건 저장할 수 있습니다.");
  const ids = new Set<string>();
  for (const row of rows) {
    validateExpense(row);
    const id = recordKey("expenses", row);
    if (ids.has(id)) throw new Error("일괄 입력에 같은 기록 ID가 있습니다.");
    ids.add(id);
  }
  if (cloudConfigured()) {
    const { storeId, role } = await getStoreAccess();
    if (role !== "owner") throw new Error("관리자만 운영비용을 저장할 수 있습니다.");
    const records = rows.map(row => ({ store_id: storeId, collection: "expenses", record_key: recordKey("expenses", row), payload: row }));
    const { error } = await getSupabase().from("store_records").upsert(records, { onConflict: "store_id,collection,record_key", ignoreDuplicates: true });
    if (error) throw new Error(`일괄 저장을 확인하지 못했습니다: ${error.message}`);
    clearDatasetSessionCache();
    return;
  }
  await db.transaction("rw", db.expenses, async () => {
    const existing = await db.expenses.bulkGet([...ids]);
    const newRows = rows.filter((_, index) => !existing[index]);
    if (newRows.length) await db.expenses.bulkAdd(newRows);
  });
}
