"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, Boxes, Check, ClipboardList, FlaskConical, RefreshCw, ReceiptText, TrendingUp } from "lucide-react";
import { aggregateProfitability, calculateActualPnl, inPeriod, periodFor, type PeriodUnit } from "@/lib/calculations";
import { readDataset, clearDatasetSessionCache } from "@/lib/data/database";
import type { CafeDataset } from "@/lib/data/types";
import { numberOf, valueOf, won } from "@/lib/format";
import { seoulToday } from "@/lib/inventoryDomain";
import { operationsOverview } from "@/lib/operationsOverview";
import { useCafeData } from "./DataProvider";
import { PeriodFilters } from "./PeriodFilters";
import { MonthlyPerformance } from "./MonthlyPerformance";
import "./operations-v2.css";

export function Dashboard() {
  const { cloud, access, summary } = useCafeData();
  const canWrite = !cloud || access?.role === "owner" || access?.role === "editor";
  const canViewExpenses = !cloud || access?.role === "owner";
  const [data, setData] = useState<CafeDataset | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [unit, setUnit] = useState<PeriodUnit>("month");
  const [date, setDate] = useState(seoulToday);
  const today = seoulToday();
  const load = useCallback(async () => {
    setLoading(true); setError("");
    try { setData(await readDataset()); }
    catch (err) { setError(err instanceof Error ? err.message : "운영 자료를 불러오지 못했습니다."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => {
    let ignore = false;
    readDataset().then(next => { if (!ignore) { setData(next); setLoading(false); } }).catch(err => {
      if (!ignore) { setError(err instanceof Error ? err.message : "운영 자료를 불러오지 못했습니다."); setLoading(false); }
    });
    return () => { ignore = true; };
  }, [summary]);
  const overview = useMemo(() => data ? operationsOverview(data, today) : null, [data, today]);
  const period = periodFor(unit, date || today);
  const actual = useMemo(() => data ? calculateActualPnl(data, period) : null, [data, period.start, period.end]); // eslint-disable-line react-hooks/exhaustive-deps
  const profits = useMemo(() => data ? aggregateProfitability(data, data.sales.filter(row => inPeriod(valueOf(row, "date"), period)), "전체") : [], [data, period.start, period.end]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading && !data) return <section className="page ops-page"><div className="empty-card" role="status"><h2>운영 자료를 불러오고 있습니다</h2><p>저장된 기록과 오늘 확인할 항목을 정리합니다.</p></div></section>;
  if (error) return <section className="page ops-page"><div className="empty-card" role="alert"><h2>자료를 불러오지 못했습니다</h2><p>{error}</p><button className="button primary" onClick={() => void load()}>다시 불러오기</button></div></section>;
  if (!data || !overview || !actual) return <section className="page ops-page">
    <div className="ops-hero"><div><p className="eyebrow">DAILY OPERATIONS</p><h1>오늘의 운영</h1><p>매장의 하루를 한곳에서 준비합니다.</p></div><span className="ops-date">{today.replaceAll("-", ".")}</span></div>
    <div className="ops-onboarding"><ClipboardList size={32} aria-hidden="true"/><p className="eyebrow">운영 자료 준비</p><h2>{canWrite ? "첫 품목부터 시작하세요" : "아직 등록된 운영 자료가 없습니다"}</h2>
      <p>{canWrite ? "품목을 등록한 뒤 입고와 메뉴를 연결하면 판매·재고 기록을 시작할 수 있습니다." : "관리자가 품목과 메뉴를 준비하면 이곳에서 운영 기록을 확인할 수 있습니다."}</p>
      <div className="ops-onboarding-actions">{canWrite ? <Link className="button primary" href="/inventory?new=1">첫 품목 등록 <ArrowRight size={16}/></Link> : <Link className="button secondary" href="/inventory">품목 목록 보기</Link>}{canViewExpenses && <Link className="button secondary" href="/data">보유 자료 가져오기</Link>}</div>
      {canWrite && <p className="ops-onboarding-note">품목 등록만으로 재고가 늘어나지는 않습니다. 실제 입고를 따로 기록해 주세요.</p>}
    </div>
  </section>;

  const queue = [
    { label: "재고 부족 확인", count: overview.shortages.length, unit: "품목", description: "현재 잔량과 발주 참고량을 비교하세요.", href: "/inventory?short=1", tone: "urgent" },
    { label: "사용기한 확인", count: overview.expiringBatches.length, unit: "배치", description: "기한이 도래한 배치의 잔량과 폐기 여부를 확인하세요.", href: "/inventory/batches", tone: "urgent" },
    { label: "진행 중인 제조", count: overview.runningBatches.length, unit: "배치", description: "측정한 완성량을 입력한 뒤 사용 가능으로 전환하세요.", href: "/inventory/batches", tone: "working" },
    { label: "구매금액 보완", count: overview.pendingPurchases.length, unit: "건", description: "입고 후 아직 확정하지 않은 구매금액입니다.", href: "/costs", tone: "working" },
    { label: "재료 단가 확인", count: overview.missingPrices.length, unit: "품목", description: "오늘 적용할 유효한 가격 이력이 필요합니다.", href: "/costs", tone: "working" },
    { label: "메뉴 레시피 연결", count: overview.missingRecipes.length, unit: "메뉴", description: "현재 버전에 연결된 레시피를 확인하세요.", href: "/costs", tone: "working" },
  ];
  const tasks = queue.filter(row => row.count > 0);
  const recent = [
    ...data.sales.map(row => ({ ...row, kind: "판매", label: `${data.menus.find(menu => menu.menuId === row.menuId)?.name ?? "메뉴"} · ${numberOf(row, "quantity")}개`, href: "/sales" })),
    ...data.inventoryEvents.map(row => ({ ...row, kind: "재고", label: `${data.materials.find(item => item.materialId === row.materialId)?.name ?? "품목"} · ${row.eventType}`, href: "/inventory/history" })),
  ].sort((a, b) => valueOf(b, "date").localeCompare(valueOf(a, "date"))).slice(0, 5);
  const dayRecorded = overview.todayRecords > 0 || overview.dayStatus === "일 마감 완료";
  return <section className="page ops-page">
    <div className="ops-hero"><div><p className="eyebrow">DAILY OPERATIONS</p><h1>오늘의 운영</h1><p>{today.replaceAll("-", ".")} · 오늘 필요한 기록과 확인</p></div><button className="button secondary compact" disabled={loading} onClick={() => { clearDatasetSessionCache(); void load(); }}><RefreshCw size={16}/>{loading ? "확인 중" : "새로고침"}</button></div>

    <section className="ops-today" aria-label="오늘 기록 상태">
      <div className="ops-day-state"><span>오늘의 기록</span><strong>{overview.dayStatus}</strong><Link href="/sales">판매 내역 확인 <ArrowRight size={15}/></Link></div>
      <div className="ops-day-value"><span>오늘 결제금액</span><strong>{dayRecorded ? won(overview.todaySales) : "미입력"}</strong><small>저장된 판매 기록 기준</small></div>
      <div className="ops-day-value"><span>판매 수량</span><strong>{dayRecorded ? <>{overview.todayQuantity.toLocaleString()}<em>개</em></> : "미입력"}</strong><small>손님 수·주문 건수와 다릅니다</small></div>
    </section>

    <nav className="ops-shortcuts" aria-label="빠른 업무">
      {[
        { href: canWrite ? "/sales/new" : "/sales", label: canWrite ? "판매 입력" : "판매 기록", desc: "메뉴별 수량과 결제금액", icon: ReceiptText },
        { href: canWrite ? "/inventory/new" : "/inventory", label: canWrite ? "재고 기록" : "품목·재고", desc: "입고 · 실사 · 폐기", icon: Boxes },
        { href: "/inventory/batches", label: "제조 관리", desc: "투입부터 완성까지", icon: FlaskConical },
      ].map(({ href, label, desc, icon: Icon }) => <Link key={href} href={href}><Icon size={21} aria-hidden="true"/><div><strong>{label}</strong><span>{desc}</span></div><ArrowRight className="ops-shortcut-arrow" size={17} aria-hidden="true"/></Link>)}
    </nav>

    <div className="ops-workspace-grid">
      <section className="ops-queue" aria-labelledby="ops-queue-title">
        <div className="ops-section-heading"><div><p className="eyebrow">업무 확인</p><h2 id="ops-queue-title">지금 확인할 항목</h2></div><span>{tasks.length}가지</span></div>
        {!overview.hasSetup && <div className="ops-setup-note"><strong>기본 자료 연결이 필요합니다</strong><p>활성 품목 {overview.activeMaterials.length}개 · 활성 메뉴 {overview.activeMenus.length}개. 품목 → 입고·단가 → 메뉴·레시피 순으로 준비해 주세요.</p>{canWrite && <Link href={overview.activeMaterials.length ? "/costs" : "/inventory?new=1"}>{overview.activeMaterials.length ? "메뉴·원가 준비" : "첫 품목 등록"} <ArrowRight size={14}/></Link>}</div>}
        {tasks.length ? <div className="ops-task-list">{tasks.map(task => <Link className={`ops-task ${task.tone}`} href={task.href} key={task.label}><div><strong>{task.label}</strong><p>{task.description}</p></div><span className="ops-task-count">{task.count.toLocaleString()}<small>{task.unit}</small></span><ArrowRight size={17} aria-hidden="true"/></Link>)}</div> : <div className="ops-clear-state"><Check size={23} aria-hidden="true"/><div><h3>등록된 자료에서 경고 항목이 없습니다</h3><p>실제 재고와 기록이 맞는지 정기적으로 확인해 주세요.</p></div></div>}
        {overview.unknownTargets.length > 0 && <p className="ops-queue-note">목표 재고를 산정할 자료가 부족한 품목이 {overview.unknownTargets.length}개 있습니다.</p>}
      </section>
      <aside className="ops-side-column">
        <section className="ops-recent-panel" aria-labelledby="ops-recent-title"><div className="ops-section-heading"><h2 id="ops-recent-title">최근 운영 기록</h2></div>{recent.length ? <div className="ops-recent">{recent.map((row, index) => <Link href={row.href} key={`${row.kind}-${index}`}><span className="ops-record-type">{row.kind}</span><div><strong>{row.label}</strong><small>{valueOf(row, "date")}</small></div><ArrowRight size={15} aria-hidden="true"/></Link>)}</div> : <p className="ops-inline-empty">아직 판매·재고 기록이 없습니다. 첫 기록을 저장하면 여기에 표시됩니다.</p>}</section>
        <details className="ops-routine"><summary>영업 준비·마감 안내</summary><div className="ops-routine-body"><div><strong>영업 전</strong><p>재료 잔량, 제조 배치와 사용기한을 확인합니다.</p><Link href="/inventory">품목·재고 보기</Link></div><div><strong>기록할 때</strong><p>판매 재료는 자동 계산됩니다. 같은 사용량을 수동으로 다시 입력하지 마세요.</p></div><div><strong>마감 전</strong><p>판매 합계를 대조하고 실사·폐기·비용 누락을 확인합니다.</p><Link href="/sales">판매 합계 확인</Link></div>{cloud && canViewExpenses && <Link className="button secondary" href="/expenses">운영비용 · 월말 미팅</Link>}</div></details>
      </aside>
    </div>

    <details className="ops-review"><summary><div><span className="eyebrow">기간별 검토</span><strong>기간 실적과 월별 비교</strong></div><span className="ops-review-hint">펼쳐서 확인</span></summary><div className="ops-review-body"><PeriodFilters unit={unit} date={date} onUnit={setUnit} onDate={next => { if (next) setDate(next); }}/><p className="muted">{period.start} ~ {period.end} · {data.meta.amountBasis} · 저장된 기록 기준</p><div className="metric-grid"><Metric icon={ReceiptText} label="기간 매출" value={won(actual.total.netSales)} sub={`일 마감 매출 ${won(actual.confirmed.netSales)}`}/><Metric icon={TrendingUp} label="공헌이익" value={won(actual.total.contribution)} sub="직접원가·결제수수료 차감"/>{canViewExpenses && <Metric icon={ClipboardList} label="관리용 손익" value={won(actual.total.operatingProfit)} sub={`운영비 ${won(actual.total.expenses)} · 잠정 집계`}/>}</div><p className="editor-help">미마감·원가 미등록·비용 누락이 있으면 손익은 잠정입니다. 최종 회계 손익과 다를 수 있습니다.</p><MonthlyPerformance data={data} referenceDate={date}/><h2>수익 기여 메뉴</h2>{profits.length ? <div className="rank-list">{profits.slice(0, 5).map((row, index) => <div key={`${row.menuId}-${row.channel}`}><span>{index + 1}</span><p><strong>{row.menuName}</strong><small>{row.channel}</small></p><b>{won(row.contribution)}</b></div>)}</div> : <p className="table-empty">선택 기간의 판매 기록이 없습니다.</p>}</div></details>
  </section>;
}

function Metric({ icon: Icon, label, value, sub }: { icon: typeof ReceiptText; label: string; value: string; sub: string }) {
  return <div className="metric-card"><Icon size={18}/><span>{label}</span><strong>{value}</strong><small>{sub}</small></div>;
}
