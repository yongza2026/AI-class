import type { CafeDataset } from './data/types';
import { calculateInventory } from './calculations';
import { numberOf, valueOf } from './format';

export function operationsOverview(data: CafeDataset, today: string) {
  const inventory = calculateInventory(data).filter(row => data.materials.find(item => item.materialId === row.materialId)?.active !== false);
  const activeMaterials = data.materials.filter(row => row.active !== false);
  const missingPrices = activeMaterials.filter(row => {
    const price = data.priceHistory
      .filter(price => price.materialId === row.materialId && valueOf(price, 'effectiveDate') <= today)
      .sort((a, b) => valueOf(b, 'effectiveDate').localeCompare(valueOf(a, 'effectiveDate')))[0];
    if (!price) return true;
    const amount = numericPriceValue(price.packPrice);
    const quantity = numericPriceValue(price.packQuantity);
    return amount === null || amount < 0 || quantity === null || quantity <= 0;
  });
  const activeMenus = data.menus.filter(row => row.active !== false);
  const missingRecipes = activeMenus.filter(menu => !data.recipes.some(recipe => recipe.menuId === menu.menuId && recipe.recipeVersion === menu.recipeVersion));
  const pendingPurchases = data.purchaseLots.filter(row => row.purchaseAmount == null || row.costStatus !== '확정');
  const runningBatches = data.productionBatches.filter(row => row.status === '제조·발효 중');
  const expiringBatches = data.productionBatches.filter(row => row.status === '사용 가능' && valueOf(row, 'expiryDate') && valueOf(row, 'expiryDate') <= today);
  const shortages = inventory.filter(row => row.shortage || row.current < 0);
  const unknownTargets = inventory.filter(row => row.target === null);
  const sales = data.sales.filter(row => row.date === today);
  const day = data.calendar.find(row => row.date === today);
  return { inventory, activeMaterials, activeMenus, missingPrices, missingRecipes, pendingPurchases, runningBatches, expiringBatches, shortages, unknownTargets,
    todaySales: sales.reduce((sum,row) => sum + numberOf(row,'netSales'),0), todayQuantity: sales.reduce((sum,row) => sum + numberOf(row,'quantity'),0), todayRecords: sales.length,
    dayStatus: day?.isOpen === false ? '휴무로 등록됨' : day?.recordComplete === true ? '일 마감 완료' : sales.length ? '입력 중 · 미마감' : '판매 미입력',
    hasSetup: activeMaterials.length > 0 && activeMenus.length > 0,
  };
}

function numericPriceValue(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
