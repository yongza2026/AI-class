import Decimal from "decimal.js";
import type { CafeDataset, DataRow } from "./data/types";
import { validateInventoryQuantity } from "./inventoryDomain";
import { valueOf } from "./format";

export type BatchIngredient = { materialId: string; quantity: string };
export type BatchForm = { outputMaterialId: string; recipeVersion: string; ingredients: BatchIngredient[]; plannedYield: string; actualYield: string; startedAt: string; completedAt: string; expiryDate: string; location: string; status: "제조·발효 중" | "사용 가능"; memo: string };
function validDate(value: string) { return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value; }
export function batchYield(value: string, output: DataRow): number {
  const quantity = Number(value);
  if (!value.trim() || !Number.isFinite(quantity) || quantity <= 0) throw new Error("실제 생산량을 0보다 큰 숫자로 입력해 주세요. 예상량은 자동으로 사용하지 않습니다.");
  const error = validateInventoryQuantity(quantity, output);
  if (error) throw new Error(error);
  return quantity;
}
export function validateBatchForm(form: BatchForm, data: CafeDataset, stock: { materialId: string; current: number }[]) {
  const output = data.materials.find(row => row.materialId === form.outputMaterialId && row.sourceType === "자체 제조" && row.active !== false);
  if (!output) throw new Error("사용 중인 자체 제조 품목을 선택해 주세요.");
  if (!validDate(form.startedAt)) throw new Error("제조 시작일을 확인해 주세요.");
  if (form.completedAt && (!validDate(form.completedAt) || form.completedAt < form.startedAt)) throw new Error("완료일은 제조 시작일 이후여야 합니다.");
  if (form.expiryDate && (!validDate(form.expiryDate) || form.expiryDate < (form.completedAt || form.startedAt))) throw new Error("사용기한은 시작일 또는 완료일 이후여야 합니다.");
  const planned = Number(form.plannedYield);
  if (!form.plannedYield.trim() || !Number.isFinite(planned) || planned <= 0) throw new Error("예상 생산량은 0보다 커야 합니다.");
  const plannedError = validateInventoryQuantity(planned, output);
  if (plannedError) throw new Error(`예상 생산량: ${plannedError}`);
  const actual = form.status === "사용 가능" ? batchYield(form.actualYield, output) : null;
  const totals = new Map<string, Decimal>();
  for (const [index, line] of form.ingredients.entries()) {
    if (!line.materialId && !line.quantity.trim()) continue;
    if (!line.materialId || !line.quantity.trim()) throw new Error(`원재료 ${index + 1}행의 품목과 투입량을 모두 입력해 주세요.`);
    const material = data.materials.find(row => row.materialId === line.materialId && row.active !== false);
    if (!material) throw new Error(`원재료 ${index + 1}행의 품목을 다시 선택해 주세요.`);
    if (line.materialId === form.outputMaterialId) throw new Error("완성 품목은 투입 원재료로 선택할 수 없습니다.");
    const quantity = Number(line.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) throw new Error(`원재료 ${index + 1}행의 투입량은 0보다 커야 합니다.`);
    const error = validateInventoryQuantity(quantity, material);
    if (error) throw new Error(`${material.name}: ${error}`);
    totals.set(line.materialId, (totals.get(line.materialId) || new Decimal(0)).plus(quantity));
  }
  if (!totals.size) throw new Error("투입 원재료를 1개 이상 입력해 주세요.");
  let cost = new Decimal(0);
  const ingredients = [...totals].map(([materialId, quantity]) => {
    const material = data.materials.find(row => row.materialId === materialId)!;
    const current = stock.find(row => row.materialId === materialId)?.current ?? 0;
    if (quantity.gt(current)) throw new Error(`${material.name}: 합계 투입량 ${quantity.toString()} ${material.unit}가 현재 재고 ${current} ${material.unit}를 초과합니다.`);
    const price = data.priceHistory.filter(row => row.materialId === materialId && valueOf(row, "effectiveDate") <= form.startedAt).sort((a, b) => valueOf(b, "effectiveDate").localeCompare(valueOf(a, "effectiveDate")))[0];
    if (!price || price.packPrice == null || price.packPrice === "" || !Number.isFinite(Number(price.packPrice)) || Number(price.packPrice) < 0 || !Number.isFinite(Number(price.packQuantity)) || Number(price.packQuantity) <= 0) throw new Error(`${material.name}의 제조일 기준 매입 단가가 없습니다. 구매·원가에서 금액을 확인해 주세요.`);
    cost = cost.plus(quantity.mul(Number(price.packPrice)).div(Number(price.packQuantity)));
    return { materialId, quantity: quantity.toString() };
  });
  return { output, ingredients, planned, actual, inputCost: cost.toNumber() };
}
