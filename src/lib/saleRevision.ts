import Decimal from 'decimal.js';
import { calculateSaleSnapshot, type SaleSnapshot } from './calculations';
import type { CafeDataset, DataRow } from './data/types';
import { numberOf, valueOf } from './format';

export type SaleInput = { date: string; menuId: string; channel: '매장' | '포장'; quantity: number; netSales: number };
const money = (amount: Decimal.Value) => new Decimal(amount).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();

/** Editing quantities/payments must not silently replace the historical recipe and unit costs. */
export function prepareSaleRevision(data: CafeDataset, input: SaleInput, saleId: string, original?: DataRow) {
  const preserve = Boolean(original && original.date === input.date && original.menuId === input.menuId && original.channel === input.channel);
  let snapshot: SaleSnapshot;
  let unitPrice: number;
  let recipeVersion: string;
  if (preserve && original) {
    for (const field of ['unitPrice', 'unitFoodCostSnapshot', 'unitPackagingCostSnapshot']) {
      if (original[field] == null || !Number.isFinite(Number(original[field])) || Number(original[field]) < 0) {
        throw new Error('원판매의 가격·원가 스냅샷이 부족합니다. 원본 자료를 확인해 주세요.');
      }
    }
    unitPrice = numberOf(original, 'unitPrice');
    recipeVersion = valueOf(original, 'recipeVersion');
    const recipes = data.recipes.filter(row => row.menuId === input.menuId && row.recipeVersion === recipeVersion && (!row.channelOnly || row.channelOnly === input.channel));
    if (!recipes.length) throw new Error('원판매가 참조하는 레시피 버전을 찾지 못했습니다. 원본 레시피를 확인해 주세요.');
    const usage: SaleSnapshot['usage'] = recipes.map(recipe => {
      const material = data.materials.find(row => row.materialId === recipe.materialId);
      return { materialId: valueOf(recipe, 'materialId'), name: material ? valueOf(material, 'name') : valueOf(recipe, 'materialId'), quantity: new Decimal(numberOf(recipe, 'quantity')).mul(input.quantity).toNumber(), unit: valueOf(recipe, 'unit') };
    });
    const food = numberOf(original, 'unitFoodCostSnapshot');
    const packaging = numberOf(original, 'unitPackagingCostSnapshot');
    const normal = new Decimal(unitPrice).mul(input.quantity);
    const direct = new Decimal(food).add(packaging).mul(input.quantity);
    // Keep the recorded fee for an unchanged payment. For a changed payment, reuse its effective rate.
    const originalNet = numberOf(original, 'netSales');
    const originalFee = numberOf(original, 'paymentFee');
    const fee = input.netSales === originalNet ? new Decimal(originalFee) : new Decimal(input.netSales).mul(originalNet > 0 ? originalFee / originalNet : 0.015);
    const contribution = new Decimal(input.netSales).sub(direct).sub(fee);
    snapshot = { normalSales: money(normal), discountAmount: money(normal.sub(input.netSales)), paymentFee: money(fee), unitFoodCost: food, unitPackagingCost: packaging, directCost: money(direct), contribution: money(contribution), contributionRate: input.netSales === 0 ? null : contribution.div(input.netSales).mul(100).toNumber(), usage };
  } else {
    snapshot = calculateSaleSnapshot(data, input);
    const menu = data.menus.find(row => row.menuId === input.menuId)!;
    unitPrice = numberOf(menu, 'price');
    recipeVersion = valueOf(menu, 'recipeVersion');
  }
  const row: DataRow = {
    ...original, saleId, date: input.date, menuId: input.menuId, channel: input.channel, quantity: input.quantity, netSales: input.netSales, unitPrice, discountAmount: snapshot.discountAmount,
    paymentFee: snapshot.paymentFee, recipeVersion,
    unitFoodCostSnapshot: snapshot.unitFoodCost, unitPackagingCostSnapshot: snapshot.unitPackagingCost,
  };
  return { snapshot, row, preserved: preserve, requiresRecalculation: Boolean(original && !preserve) };
}
