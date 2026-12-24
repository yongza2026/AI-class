import { describe, expect, it } from 'vitest';
import { emptyDataset } from './data/migration';
import { prepareSaleRevision, type SaleInput } from './saleRevision';
import type { DataRow } from './data/types';
const input: SaleInput = { date: '2026-12-01', menuId: 'D', channel: '매장', quantity: 1, netSales: 10000 };
const original: DataRow = { saleId: 'S', ...input, unitPrice: 10000, recipeVersion: 'old', unitFoodCostSnapshot: 500, unitPackagingCostSnapshot: 0, paymentFee: 150, discountAmount: 0, createdAt: '2026-12-01T15:00:00Z', memo: '원판매 메모' };
function dataset() {
  return { ...emptyDataset('2026-12-24'),
    menus: [{ menuId: 'D', name: '음료', price: 15000, recipeVersion: 'new' }],
    materials: [{ materialId: 'M', name: '재료', unit: 'ml' }],
    recipes: [{ menuId: 'D', materialId: 'M', recipeVersion: 'old', quantity: 10, unit: 'ml' }, { menuId: 'D', materialId: 'M', recipeVersion: 'new', quantity: 30, unit: 'ml' }],
    priceHistory: [{ materialId: 'M', effectiveDate: '2026-12-01', packPrice: 5000, packQuantity: 100 }],
  };
}
describe('판매 수정의 과거 스냅샷 보존', () => {
  it('변경 없이 저장하면 가격·원가·레시피·메모를 그대로 보존하고 이전 소비량을 미리 보여준다', () => {
    const result = prepareSaleRevision(dataset(), input, 'S', original);
    expect(result.row).toMatchObject(original);
    expect(result.snapshot.normalSales).toBe(10000);
    expect(result.snapshot.unitFoodCost).toBe(500);
    expect(result.snapshot.usage[0].quantity).toBe(10);
    expect(result.preserved).toBe(true);
    expect(result.requiresRecalculation).toBe(false);
  });
  it('수량과 결제액 변경은 이전 단가와 레시피를 기준으로 비례 반영한다', () => {
    const result = prepareSaleRevision(dataset(), { ...input, quantity: 2, netSales: 18000 }, 'S', original);
    expect(result.snapshot.normalSales).toBe(20000);
    expect(result.snapshot.directCost).toBe(1000);
    expect(result.snapshot.discountAmount).toBe(2000);
    expect(result.snapshot.paymentFee).toBe(270);
    expect(result.snapshot.usage[0].quantity).toBe(20);
    expect(result.row.recipeVersion).toBe('old');
    expect(result.row.memo).toBe('원판매 메모');
  });
  it('판매일을 바꿀 때는 재계산 확인을 요구하고 새로운 계산 근거를 함께 반환한다', () => {
    const result = prepareSaleRevision(dataset(), { ...input, date: '2026-12-24' }, 'S', original);
    expect(result.requiresRecalculation).toBe(true);
    expect(result.row.recipeVersion).toBe('new');
    expect(result.row.unitPrice).toBe(15000);
    expect(result.snapshot.unitFoodCost).toBe(1500);
    expect(result.snapshot.usage[0].quantity).toBe(30);
    expect(result.row.memo).toBe('원판매 메모');
  });
  it('원판매 원가가 누락됐으면 현재 값으로 조용히 보충하지 않고 중단한다', () => {
    expect(() => prepareSaleRevision(dataset(), input, 'S', { ...original, unitFoodCostSnapshot: undefined })).toThrow('스냅샷');
  });
  it('명시적인 0원 원가는 누락과 구별해 보존한다', () => {
    const result = prepareSaleRevision(dataset(), input, 'S', { ...original, unitFoodCostSnapshot: 0 });
    expect(result.row.unitFoodCostSnapshot).toBe(0);
  });
});
