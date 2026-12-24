import { describe, expect, it } from "vitest";
import { createBackup, parseBackup } from "./backup";
import { emptyDataset } from "./migration";
import { validateDataset } from "./schema";

describe("백업 정보 보존과 날짜 검증", () => {
  it("가격 원천, 판매 스냅샷 부가정보, 레시피 분류를 복원할 때 잃지 않는다", () => {
    const data = {
      ...emptyDataset("2026-12-24"),
      suppliers: [{ supplierId: "S", name: "가상 공급처", dataClass: "검사" }],
      materials: [{ materialId: "M", name: "가상 재료", supplierId: "S", unit: "ml", packQuantity: 1000, basePackPrice: 100, leadDays: 1, safetyDays: 1 }],
      menus: [{ menuId: "D", name: "가상 음료", price: 100, category: "음료", recipeVersion: "1" }],
      recipes: [{ menuId: "D", materialId: "M", recipeVersion: "1", quantity: 10, unit: "ml", costKind: "food" }],
      priceHistory: [{ materialId: "M", effectiveDate: "2026-12-01", packPrice: 100, packQuantity: 1000, sourceBatchId: "B", sourceLotId: "L" }],
      sales: [{ saleId: "A", date: "2026-12-24", menuId: "D", channel: "매장", quantity: 1, unitPrice: 100, discountAmount: 0, netSales: 100, paymentFee: 0, recipeVersion: "1", unitFoodCostSnapshot: 1, unitPackagingCostSnapshot: 0, createdAt: "2026-12-24T10:00:00Z", usageJson: "[]" }],
    };
    const parsed = parseBackup(createBackup(data));
    expect(parsed.issues).toEqual([]);
    expect(parsed.data?.priceHistory[0].sourceBatchId).toBe("B");
    expect(parsed.data?.priceHistory[0].sourceLotId).toBe("L");
    expect(parsed.data?.recipes[0].costKind).toBe("food");
    expect(parsed.data?.sales[0].createdAt).toBe("2026-12-24T10:00:00Z");
    expect(parsed.data?.sales[0].usageJson).toBe("[]");
  });
  it("존재하지 않는 날짜와 월을 가져오기 전에 거부한다", () => {
    expect(validateDataset(emptyDataset("2026-02-30")).issues.length).toBeGreaterThan(0);
    expect(validateDataset(emptyDataset("2028-02-29")).issues).toEqual([]);
    expect(validateDataset({ ...emptyDataset("2026-12-24"), monthlyExpensePlan: [{ month: "2026-13", category: "기타", amount: 0 }] }).issues.length).toBeGreaterThan(0);
  });
});
