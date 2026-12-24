import { describe, expect, it } from "vitest";
import { emptyDataset } from "./data/migration";
import { batchYield, validateBatchForm, type BatchForm } from "./batchForm";
function fixture() {
  const data = emptyDataset("2026-12-24");
  data.materials = [{ materialId: "A", name: "재료", unit: "ml" }, { materialId: "B", name: "완성품", unit: "ml", sourceType: "자체 제조" }];
  data.priceHistory = [{ materialId: "A", effectiveDate: "2026-12-01", packPrice: 2000, packQuantity: 100 }];
  const form: BatchForm = { outputMaterialId: "B", ingredients: [{ materialId: "A", quantity: "60" }], recipeVersion: "v1", plannedYield: "50", actualYield: "", startedAt: "2026-12-24", completedAt: "", expiryDate: "", location: "", status: "제조·발효 중", memo: "" };
  return { data, form, stock: [{ materialId: "A", current: 100 }] };
}
describe("제조 입력 검증", () => {
  it("같은 재료의 복수 행을 합산해 재고 초과를 막는다", () => {
    const { data, form, stock } = fixture();
    form.ingredients.push({ materialId: "A", quantity: "60" });
    expect(() => validateBatchForm(form, data, stock)).toThrow("합계 투입량");
    form.ingredients[1].quantity = "20";
    const result = validateBatchForm(form, data, stock);
    expect(result.ingredients).toEqual([{ materialId: "A", quantity: "80" }]);
    expect(result.inputCost).toBe(1600);
  });
  it("불완전한 원재료 행과 잘못된 수량을 조용히 버리지 않는다", () => {
    const { data, form, stock } = fixture();
    for (const line of [{ materialId: "A", quantity: "" }, { materialId: "", quantity: "2" }, { materialId: "A", quantity: "-1" }, { materialId: "A", quantity: "Infinity" }]) {
      expect(() => validateBatchForm({ ...form, ingredients: [line] }, data, stock)).toThrow();
    }
  });
  it("완료 시 실제량을 요구하고 예상량으로 대체하지 않는다", () => {
    const { data, form, stock } = fixture();
    expect(() => validateBatchForm({ ...form, status: "사용 가능" }, data, stock)).toThrow("실제 생산량");
    expect(() => batchYield("0.5", { unit: "개", allowFraction: false })).toThrow("소수");
  });
  it("미등록 원가는 차단하지만 명시된 무료 원가는 허용한다", () => {
    const { data, form, stock } = fixture();
    data.priceHistory[0].packPrice = null;
    expect(() => validateBatchForm(form, data, stock)).toThrow("매입 단가");
    data.priceHistory[0].packPrice = 0;
    expect(validateBatchForm(form, data, stock).inputCost).toBe(0);
  });
  it("불가능한 날짜와 역전된 완료일·사용기한을 거부한다", () => {
    const { data, form, stock } = fixture();
    for (const change of [{ startedAt: "2026-02-30" }, { completedAt: "2026-12-23" }, { expiryDate: "2026-12-20" }]) expect(() => validateBatchForm({ ...form, ...change }, data, stock)).toThrow();
  });
});
