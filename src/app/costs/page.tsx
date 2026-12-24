import { Suspense } from "react";
import CostManager from "@/components/CostManager";
import { PurchaseLedger } from "@/components/PurchaseLedger";

export default function CostsPage() {
  return <section className="page costs-workspace">
    <div className="page-heading"><div><p className="eyebrow">구매 기록 · 원가 관리</p><h1>구매·원가</h1><p>입고한 품목의 구매금액을 보완하고, 재료 단가와 제품별 원가를 확인합니다.</p></div></div>
    <PurchaseLedger embedded/>
    <Suspense fallback={<p>원가 설정을 불러오고 있습니다…</p>}><CostManager embedded/></Suspense>
  </section>;
}
