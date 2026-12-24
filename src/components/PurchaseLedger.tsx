"use client";

import { useEffect, useRef, useState } from "react";
import { clearDatasetSessionCache, readDataset, replaceDataset } from "@/lib/data/database";
import { auditRow } from "@/lib/data/migration";
import type { CafeDataset, DataRow } from "@/lib/data/types";
import { numberOf, qty, valueOf, won } from "@/lib/format";
import { useCafeData } from "./DataProvider";
import "./workflow-panels.css";

export function PurchaseLedger({ embedded = false }: { embedded?: boolean }) {
  const { refresh, cloud, access } = useCafeData();
  const canWrite = !cloud || access?.role === "owner" || access?.role === "editor";
  const [data, setData] = useState<CafeDataset | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<{ lotId: string; amount: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const amountRef = useRef<HTMLInputElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (error) { errorRef.current?.focus(); errorRef.current?.scrollIntoView({ block: "nearest" }); } }, [error]);
  useEffect(() => { let active = true; void readDataset().then(next => { if (active) setData(next); }).catch(() => { if (active) setError("매입 기록을 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요."); }); return () => { active = false; }; }, []);

  function open(lot: DataRow) {
    if (!canWrite || savingRef.current) return;
    if (editing?.amount.trim() && !confirm("입력 중인 구매금액을 취소하고 다른 기록을 열까요?")) return;
    setEditing({ lotId: valueOf(lot, "lotId"), amount: "" }); setError(""); setMessage("");
    requestAnimationFrame(() => amountRef.current?.focus());
  }
  function cancel() {
    if (savingRef.current) return;
    if (editing?.amount.trim() && !confirm("입력 중인 구매금액을 취소할까요?")) return;
    setEditing(null); setError("");
  }
  async function complete(event: React.FormEvent) {
    event.preventDefault();
    if (!editing || savingRef.current || !canWrite) return;
    setError(""); setMessage("");
    const raw = editing.amount.trim();
    const amount = Number(raw.replaceAll(",", ""));
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(raw) || !Number.isSafeInteger(amount) || amount < 0) {
      setError("구매금액을 0 이상의 원 단위 정수로 입력해 주세요. 무료 입고는 0을 직접 입력합니다.");
      amountRef.current?.focus(); return;
    }
    savingRef.current = true; setSaving(true);
    try {
      clearDatasetSessionCache();
      const fresh = await readDataset();
      if (!fresh) throw new Error("현재 매입 자료를 찾지 못했습니다. 입력 내용은 유지됩니다.");
      const lot = fresh.purchaseLots.find(row => row.lotId === editing.lotId);
      if (!lot) throw new Error("수정할 매입 기록을 찾지 못했습니다. 최신 자료를 확인해 주세요.");
      // A previous request may already have committed before its response was lost.
      if (lot.costStatus === "확정") { setData(fresh); setEditing(null); setMessage("이미 금액이 확정된 기록입니다. 최신 금액을 불러왔으며 추가로 변경하지 않았습니다."); void refresh().catch(() => undefined); return; }
      const receipt = fresh.inventoryEvents.find(row => row.eventId === lot.eventId);
      if (!receipt || receipt.materialId !== lot.materialId || receipt.eventType !== "입고") throw new Error("이 매입과 연결된 입고 기록을 확인할 수 없습니다. 관리자에게 확인해 주세요.");
      const quantity = Number(lot.baseQuantity);
      if (lot.baseQuantity == null || lot.baseQuantity === "" || !Number.isFinite(quantity) || quantity <= 0) throw new Error("입고량이 없거나 올바르지 않아 단가를 계산할 수 없습니다. 입고 기록을 먼저 확인해 주세요.");
      if (!valueOf(lot, "date")) throw new Error("입고일이 없어 단가를 반영할 수 없습니다.");
      const unitCost = amount / quantity;
      if (!Number.isFinite(unitCost)) throw new Error("입고량과 구매금액으로 단가를 계산할 수 없습니다.");
      const updatedLot = { ...lot, purchaseAmount: amount, costStatus: "확정" };
      const updatedEvent = { ...receipt, purchaseAmount: amount, costStatus: "확정", unitCost };
      const next = {
        ...fresh,
        purchaseLots: fresh.purchaseLots.map(row => row.lotId === lot.lotId ? updatedLot : row),
        inventoryEvents: fresh.inventoryEvents.map(row => row.eventId === receipt.eventId ? updatedEvent : row),
        // Preserve the existing material + date key until a separate price-history migration.
        priceHistory: [...fresh.priceHistory.filter(row => !(row.materialId === lot.materialId && row.effectiveDate === lot.date)), { materialId: lot.materialId, effectiveDate: lot.date, packPrice: amount, packQuantity: quantity, sourceLotId: lot.lotId }],
        auditLog: [...fresh.auditLog, auditRow("금액 보완", "purchaseLots", valueOf(lot, "lotId"), lot, updatedLot, "입고 후 구매금액 입력")],
      };
      await replaceDataset(next); setData(next); setEditing(null);
      setMessage("구매금액과 해당 일자의 재료 단가를 갱신했습니다. 입고 수량은 그대로 유지됩니다.");
      void refresh().catch(() => undefined);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "구매금액을 저장하지 못했습니다. 입력 내용은 유지됩니다."); }
    finally { savingRef.current = false; setSaving(false); }
  }

  if (!data?.purchaseLots.length && !error) return null;
  const rows = [...(data?.purchaseLots ?? [])].sort((a, b) => valueOf(b, "date").localeCompare(valueOf(a, "date")));
  const selected = data?.purchaseLots.find(row => row.lotId === editing?.lotId);
  const materialName = (row: DataRow) => String(data?.materials.find(item => item.materialId === row.materialId)?.name || "품목 확인 필요");
  const quantityLabel = (row: DataRow) => row.baseQuantity == null || !Number.isFinite(Number(row.baseQuantity)) || Number(row.baseQuantity) <= 0
    ? "수량 확인 필요" : qty(Number(row.baseQuantity), valueOf(data?.materials.find(item => item.materialId === row.materialId) ?? {}, "unit"));
  const amountLabel = (row: DataRow) => row.purchaseAmount == null ? "미입력" : won(numberOf(row, "purchaseAmount"));
  const statusBadge = (row: DataRow) => <span className={`badge ${row.costStatus === "확정" ? "verified" : "pending"}`}>{row.costStatus || "미확정"}</span>;
  const amountAction = (row: DataRow) => canWrite && row.costStatus !== "확정"
    ? <button type="button" disabled={saving} className="button secondary compact" aria-label={`${materialName(row)} ${row.date} 금액 보완`} onClick={() => open(row)}>금액 보완</button>
    : !canWrite ? <span className="workflow-readonly">조회 전용</span> : null;

  return <section className={embedded ? "purchase-section" : "page purchase-section"}>
    <div className="section-heading"><div><p className="eyebrow">입고와 자동 연결</p><h2>매입 기록</h2><p>입고 때 기록한 구매금액을 확인하고, 미입력 금액을 보완합니다.</p></div></div>
    {message && <div className="notice info" role="status">{message}</div>}
    {error && !(editing && selected && canWrite) && <div id="purchase-amount-error" ref={errorRef} tabIndex={-1} className="notice error" role="alert">{error}</div>}
    {editing && selected && canWrite && <form className="workflow-amount-editor" onSubmit={complete} aria-labelledby="purchase-edit-title" aria-busy={saving}>
      <div className="workflow-form-heading"><p className="eyebrow">구매금액 보완</p><h3 id="purchase-edit-title">{materialName(selected)}</h3><p>{selected.date} · 입고량 {quantityLabel(selected)}</p></div>
      {error && <div id="purchase-amount-error" ref={errorRef} tabIndex={-1} className="notice error" role="alert">{error}</div>}
      <div className="form-grid one workflow-single-field"><label><span className="workflow-label-row">구매 총액 <small className="workflow-required" aria-hidden="true">필수</small></span><span className="workflow-amount-field"><input ref={amountRef} type="text" inputMode="numeric" required disabled={saving} aria-label="구매 총액 (부가세 포함, 원)" value={editing.amount} aria-invalid={Boolean(error)} aria-describedby={`purchase-amount-help${error ? " purchase-amount-error" : ""}`} onChange={event => setEditing({ ...editing, amount: event.target.value })} placeholder="예: 35,000" /><span aria-hidden="true">원</span></span></label></div>
      <p id="purchase-amount-help" className="editor-help">부가세를 포함한 총액을 입력하세요. 빈칸은 미입력이며, 무료로 받은 입고만 0을 직접 입력합니다.</p>
      <p className="workflow-inline-note">같은 품목·같은 날짜의 단가는 마지막 저장 기준으로 갱신됩니다. 각 매입 기록의 구매 총액은 유지됩니다.</p>
      <div className="workflow-editor-actions"><button type="button" className="button secondary" disabled={saving} onClick={cancel}>취소</button><button className="button primary" disabled={saving}>{saving ? "저장 중…" : "구매금액 확정"}</button></div>
    </form>}
    <div className="card table-card workflow-desktop"><div className="table-wrap"><table className="data-table"><thead><tr><th>입고일 / 로트</th><th>품목</th><th>입고량</th><th>공급처</th><th>구매금액</th><th>상태</th><th>관리</th></tr></thead><tbody>{rows.map(row => <tr key={valueOf(row, "lotId")} className={editing?.lotId === row.lotId ? "workflow-selected-row" : ""}>
      <td className="workflow-id-cell">{row.date}<small>{row.lotCode || row.lotId}</small></td><td>{materialName(row)}</td><td>{quantityLabel(row)}</td>
      <td>{data?.suppliers.find(item => item.supplierId === row.supplierId)?.name || "미입력"}</td><td className="num">{amountLabel(row)}</td><td>{statusBadge(row)}</td><td>{amountAction(row) ?? "—"}</td>
    </tr>)}</tbody></table></div></div>
    <div className="workflow-mobile workflow-card-list" aria-label="매입 기록 목록">{rows.map(row => <article className={`workflow-record-card${editing?.lotId === row.lotId ? " is-selected" : ""}`} key={valueOf(row, "lotId")}>
      <div className="workflow-record-heading"><div><p>{row.date} 입고</p><h3>{materialName(row)}</h3></div>{statusBadge(row)}</div>
      <dl className="workflow-record-facts"><div><dt>입고량</dt><dd>{quantityLabel(row)}</dd></div><div><dt>구매금액</dt><dd className={row.purchaseAmount == null ? "workflow-missing" : ""}>{amountLabel(row)}</dd></div><div className="workflow-fact-wide"><dt>공급처</dt><dd>{data?.suppliers.find(item => item.supplierId === row.supplierId)?.name || "미입력"}</dd></div></dl>
      <p className="workflow-record-reference">로트 {row.lotCode || row.lotId}</p>
      {(row.costStatus !== "확정" || !canWrite) && <div className="workflow-record-action">{amountAction(row)}</div>}
    </article>)}</div>
  </section>;
}
