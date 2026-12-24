"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { calculateInventory } from "@/lib/calculations";
import { clearDatasetSessionCache, readDataset, replaceDataset } from "@/lib/data/database";
import { auditRow, emptyDataset } from "@/lib/data/migration";
import type { CafeDataset, DataRow } from "@/lib/data/types";
import { seoulToday } from "@/lib/inventoryDomain";
import { numberOf, qty, valueOf, won } from "@/lib/format";
import { useCafeData } from "./DataProvider";
import { MaterialEditor } from "./MaterialEditor";
import { useDialogFocus } from "./useDialogFocus";
import { batchYield, validateBatchForm, type BatchForm as Form } from "@/lib/batchForm";
import "./workflow-panels.css";

export function BatchManager() {
  const materialFilter=useSearchParams().get("material")??"";
  const { refresh, cloud, access }=useCafeData();
  const canWrite=!cloud||access?.role==="owner"||access?.role==="editor";
  const [editorOpen,setEditorOpen]=useState(false);
  const [saving,setSaving]=useState(false);
  const savingRef=useRef(false);
  const errorRef=useRef<HTMLDivElement>(null);
  const dialogRef=useRef<HTMLFormElement>(null); const [data,setData]=useState<CafeDataset|null>(null); const [form,setForm]=useState<Form|null>(null); const [message,setMessage]=useState("");
  const [loadError,setLoadError]=useState("");
  const initialForm = useRef("");
  const draftBatchId = useRef("");
  const [completion,setCompletion]=useState<{batch:DataRow;actual:string}|null>(null);
  useEffect(()=>{if(message){errorRef.current?.focus();errorRef.current?.scrollIntoView({block:"nearest"});}},[message]);
  useEffect(()=>{void readDataset().then((next)=>setData(next??emptyDataset(seoulToday()))).catch(()=>setLoadError("제조 기록을 불러오지 못했습니다. 페이지를 새로고침해 주세요."));},[]);
  const listedBatches=(data?.productionBatches??[]).filter((row)=>!materialFilter||row.outputMaterialId===materialFilter);
  const outputs=(data?.materials??[]).filter((row)=>row.sourceType==="자체 제조"&&row.active!==false);
  function closeForm(){
    if(savingRef.current)return;
    if(((form&&JSON.stringify(form)!==initialForm.current)||(completion?.actual))&&!confirm("입력 중인 제조 기록을 취소할까요?"))return;
    setForm(null);setCompletion(null);setMessage("");
  }
  useDialogFocus(dialogRef,!!form||!!completion,closeForm);
  useEffect(()=>{
    const unsaved=Boolean((form&&JSON.stringify(form)!==initialForm.current)||completion?.actual);
    const warn=(event:BeforeUnloadEvent)=>{if(unsaved){event.preventDefault();event.returnValue="";}};
    window.addEventListener("beforeunload",warn);return()=>window.removeEventListener("beforeunload",warn);
  },[form,completion]);
  function open(source=data,preferredId=materialFilter){
    if(!canWrite||!source)return;
    setMessage("");
    const available=source.materials.filter((row)=>row.sourceType==="자체 제조"&&row.active!==false);
    if(!available.length){setEditorOpen(true);return;}
    const first=available.find((row)=>row.materialId===preferredId)??available[0];
    const draft:Form={outputMaterialId:valueOf(first,"materialId"),recipeVersion:"v1",ingredients:[{materialId:"",quantity:""}],plannedYield:"",actualYield:"",startedAt:seoulToday(),completedAt:"",expiryDate:"",location:valueOf(first,"location"),status:"제조·발효 중",memo:""};initialForm.current=JSON.stringify(draft);draftBatchId.current=`BAT-${crypto.randomUUID()}`;setForm(draft);
  }
  async function submit(event:React.FormEvent){
    event.preventDefault();if(!form||savingRef.current||!canWrite)return;
    savingRef.current=true;setSaving(true);setMessage("");
    try{
      clearDatasetSessionCache();
      const fresh=await readDataset();
      if(!fresh)throw new Error("현재 자료를 불러오지 못했습니다. 입력 내용은 유지됩니다.");
      if(fresh.productionBatches.some(row=>row.batchId===draftBatchId.current)){setData(fresh);setForm(null);setMessage("앞선 저장 요청이 이미 반영되어 최신 기록을 불러왔습니다. 재시도 중 바꾼 입력은 추가로 반영되지 않았습니다.");void refresh().catch(()=>undefined);return;}
      const {output,ingredients,planned,actual,inputCost}=validateBatchForm(form,fresh,calculateInventory(fresh));
      const id=draftBatchId.current;
      const batch:DataRow={batchId:id,outputMaterialId:form.outputMaterialId,recipeVersion:form.recipeVersion,ingredientsJson:JSON.stringify(ingredients),plannedYield:planned,actualYield:actual,unit:output.unit,startedAt:form.startedAt,productionDate:form.completedAt||form.startedAt,completedAt:form.status==="사용 가능"?(form.completedAt||form.startedAt):null,expiryDate:form.expiryDate||null,location:form.location||null,status:form.status,inputCost:Math.round(inputCost),unitCost:actual===null?null:inputCost/actual,memo:form.memo||null};
      const inputEvents=ingredients.map((line,index)=>({eventId:`${id}-IN-${index+1}`,date:form.startedAt,materialId:line.materialId,eventType:"제조투입",quantity:-Number(line.quantity),unit:fresh.materials.find(row=>row.materialId===line.materialId)?.unit,reason:`${id} 제조 투입`,sourceType:"production",sourceId:id}));
      const outputEvents:DataRow[]=actual===null?[]:[{eventId:`${id}-OUT`,date:form.completedAt||form.startedAt,materialId:form.outputMaterialId,eventType:"제조완성",quantity:actual,unit:output.unit,reason:`${id} 제조 완성`,unitCost:inputCost/actual,sourceType:"production",sourceId:id}];
      const next={...fresh,productionBatches:[...fresh.productionBatches,batch],inventoryEvents:[...fresh.inventoryEvents,...inputEvents,...outputEvents],priceHistory:actual===null?fresh.priceHistory:[...fresh.priceHistory,{materialId:form.outputMaterialId,effectiveDate:form.completedAt||form.startedAt,packPrice:Math.round(inputCost),packQuantity:actual,sourceBatchId:id}],auditLog:[...fresh.auditLog,auditRow("추가","productionBatches",id,null,batch,"제조 배치 생성")]};
      await replaceDataset(next);setData(next);setForm(null);setMessage(form.status==="사용 가능"?"제조 기록을 저장했습니다. 사용한 재료를 차감하고 완성품 재고를 추가했습니다.":"제조 기록을 저장하고 사용한 재료를 차감했습니다. 완성되면 ‘사용 가능 전환’을 눌러 주세요.");void refresh().catch(()=>undefined);
    }catch(error){setMessage(error instanceof Error?error.message:"제조 배치를 저장하지 못했습니다.");}
    finally{savingRef.current=false;setSaving(false);}
  }
  async function makeAvailable(event:React.FormEvent){
    event.preventDefault();if(!completion||savingRef.current||!canWrite)return;
    savingRef.current=true;setSaving(true);setMessage("");
    try{
      clearDatasetSessionCache();const fresh=await readDataset();
      if(!fresh)throw new Error("현재 자료를 불러오지 못했습니다. 다시 시도해 주세요.");
      const batch=fresh.productionBatches.find(row=>row.batchId===completion.batch.batchId);
      if(!batch)throw new Error("제조 배치를 찾지 못했습니다.");
      if(batch.status!=="제조·발효 중"||fresh.inventoryEvents.some(row=>row.eventId===`${batch.batchId}-OUT`)){setData(fresh);setCompletion(null);setMessage("이미 완료된 배치입니다. 최신 기록을 불러왔습니다.");return;}
      const output=fresh.materials.find(row=>row.materialId===batch.outputMaterialId);
      if(!output)throw new Error("완성 품목을 찾지 못했습니다.");
      const actual=batchYield(completion.actual,output);
      if(batch.inputCost==null||!Number.isFinite(Number(batch.inputCost))||Number(batch.inputCost)<0)throw new Error("투입 원가가 확정되지 않았습니다. 관리자에게 확인해 주세요.");
      if(valueOf(batch,"startedAt")>seoulToday())throw new Error("제조 시작일이 아직 지나지 않았습니다.");
      if(batch.expiryDate&&valueOf(batch,"expiryDate")<seoulToday())throw new Error("사용기한이 지난 배치입니다. 사용 가능으로 전환하기 전에 관리자가 확인해 주세요.");
      const eventRow:DataRow={eventId:`${batch.batchId}-OUT`,date:seoulToday(),materialId:batch.outputMaterialId,eventType:"제조완성",quantity:actual,unit:output.unit,reason:`${batch.batchId} 제조 완성`,unitCost:numberOf(batch,"inputCost")/actual,sourceType:"production",sourceId:batch.batchId};
      const updated={...batch,status:"사용 가능",actualYield:actual,completedAt:seoulToday(),productionDate:seoulToday(),unitCost:numberOf(batch,"inputCost")/actual};
      const next={...fresh,productionBatches:fresh.productionBatches.map(row=>row.batchId===batch.batchId?updated:row),inventoryEvents:[...fresh.inventoryEvents,eventRow],priceHistory:[...fresh.priceHistory,{materialId:batch.outputMaterialId,effectiveDate:seoulToday(),packPrice:numberOf(batch,"inputCost"),packQuantity:actual,sourceBatchId:batch.batchId}],auditLog:[...fresh.auditLog,auditRow("상태 변경","productionBatches",valueOf(batch,"batchId"),batch,updated,"사용 가능 전환")]};
      await replaceDataset(next);setData(next);setCompletion(null);setMessage("배치를 사용 가능 상태로 전환하고 완성 재고를 반영했습니다.");void refresh().catch(()=>undefined);
    }catch(error){setMessage(error instanceof Error?error.message:"완료 기록을 저장하지 못했습니다. 입력 내용은 유지됩니다.");}
    finally{savingRef.current=false;setSaving(false);}
  }
  function beginCompletion(batch: DataRow) {
    if (!canWrite || savingRef.current) return;
    setMessage(""); setCompletion({ batch, actual: "" });
  }
  if (!data) return <section className="page"><div className="empty-card" role="status"><h2>{loadError || "제조 기록을 불러오는 중입니다…"}</h2>{loadError && <button className="button secondary" onClick={() => window.location.reload()}>다시 불러오기</button>}</div></section>;
  const outputName = (batch: DataRow) => String(data.materials.find(row => row.materialId === batch.outputMaterialId)?.name ?? "품목 확인 필요");
  const yieldLabel = (batch: DataRow) => batch.actualYield ? qty(numberOf(batch, "actualYield"), valueOf(batch, "unit")) : `예상 ${qty(numberOf(batch, "plannedYield"), valueOf(batch, "unit"))}`;
  const costLabel = (batch: DataRow) => batch.inputCost == null ? "원가 미확정" : won(numberOf(batch, "inputCost"));
  const statusBadge = (batch: DataRow) => <span className={`badge ${batch.status === "사용 가능" ? "verified" : "pending"}`}>{batch.status}</span>;
  const completionAction = (batch: DataRow) => canWrite && batch.status === "제조·발효 중"
    ? <button type="button" className="button secondary compact" disabled={saving} onClick={() => beginCompletion(batch)} aria-label={`${outputName(batch)} ${batch.batchId} 사용 가능 전환`}>사용 가능 전환</button> : null;
  const outputUnit = form ? valueOf(data.materials.find(row => row.materialId === form.outputMaterialId) ?? {}, "unit") : "";

  return <section className="page">
    <div className="page-heading"><div><p className="eyebrow">코디얼 · 발효액 · 베이스</p><h1>제조 배치</h1><p>사용한 재료부터 실제 완성량까지, 한 번의 제조를 기록합니다.</p></div>{canWrite && <div className="actions">{outputs.length > 0 && <button className="button secondary" onClick={() => { setMessage(""); setEditorOpen(true); }}>제조할 품목 추가</button>}<button className="button primary" onClick={() => open()}><Plus size={16}/>{outputs.length ? "제조 시작" : "제조할 품목 등록"}</button></div>}</div>
    {materialFilter && <p>선택 품목: {data.materials.find(row => row.materialId === materialFilter)?.name ?? "찾을 수 없음"} · <Link href="/inventory/batches">전체 배치 보기</Link></p>}
    {message && !form && !completion && <div className="notice info" role="status"><span>{message}</span></div>}
    {!outputs.length ? <div className="batch-onboarding card"><p className="eyebrow">처음 시작하기</p><h2>무엇을 만드시나요?</h2><p>레몬 코디얼, 과일 발효액, 칵테일 베이스처럼<br/>매장에서 만들 품목을 먼저 등록해 주세요.</p><ol className="batch-steps"><li><strong>만들 품목 등록</strong><span>이름·단위·용기 용량 입력</span></li><li><strong>재료와 제조량 입력</strong><span>사용한 원재료와 수량 선택</span></li><li><strong>제조 기록 저장</strong><span>사용한 원재료를 재고에 반영</span></li></ol>{canWrite ? <button className="button primary" onClick={() => open()}><Plus size={16}/>제조할 품목 등록</button> : <p>품목 등록은 매장 관리자에게 요청해 주세요.</p>}<p className="batch-safety">품목만 등록하면 재고는 바뀌지 않습니다. 완성품 재고는 ‘사용 가능’으로 저장할 때 추가됩니다.</p></div> : !listedBatches.length ? <div className="empty-card"><h2>{materialFilter ? "이 품목의 제조 기록이 없습니다" : "첫 제조 기록을 남겨보세요"}</h2><p>{canWrite ? "만들 품목을 고르고 사용한 재료와 제조량을 입력하세요." : "제조 기록이 등록되면 진행 상태와 완성량을 확인할 수 있습니다."}</p>{canWrite && <button className="button primary" onClick={() => open()}>제조 시작</button>}</div> : null}
    {listedBatches.length > 0 && <>
      <div className="card table-card workflow-desktop"><div className="table-wrap"><table className="data-table"><thead><tr><th>배치</th><th>완성 품목</th><th>시작일</th><th>완료일</th><th>생산량</th><th>제조 원가</th><th>사용기한</th><th>상태</th><th>관리</th></tr></thead><tbody>{listedBatches.map(batch => <tr key={valueOf(batch, "batchId")}><td className="workflow-id-cell"><strong>{batch.batchId}</strong><small>{batch.recipeVersion}</small></td><td>{outputName(batch)}</td><td>{batch.startedAt}</td><td>{batch.completedAt || (batch.status === "제조·발효 중" ? "완료 전" : batch.productionDate || "미입력")}</td><td>{yieldLabel(batch)}</td><td>{costLabel(batch)}</td><td>{batch.expiryDate || "미입력"}</td><td>{statusBadge(batch)}</td><td>{completionAction(batch)}</td></tr>)}</tbody></table></div></div>
      <div className="workflow-mobile workflow-card-list" aria-label="제조 배치 목록">{listedBatches.map(batch => <article className="workflow-record-card" key={valueOf(batch, "batchId")}>
        <div className="workflow-record-heading"><div><p>{batch.startedAt} 시작</p><h3>{outputName(batch)}</h3></div>{statusBadge(batch)}</div>
        <dl className="workflow-record-facts"><div><dt>생산량</dt><dd>{yieldLabel(batch)}</dd></div><div><dt>사용기한</dt><dd className={!batch.expiryDate ? "workflow-missing" : ""}>{batch.expiryDate || "미입력"}</dd></div><div><dt>완료일</dt><dd>{batch.completedAt || (batch.status === "제조·발효 중" ? "완료 전" : batch.productionDate || "미입력")}</dd></div><div><dt>제조 원가</dt><dd>{costLabel(batch)}</dd></div></dl>
        <p className="workflow-record-reference">배치 {batch.batchId} · {batch.recipeVersion}</p>
        {canWrite && batch.status === "제조·발효 중" && <div className="workflow-record-action">{completionAction(batch)}</div>}
      </article>)}</div>
    </>}
    {editorOpen && canWrite && <MaterialEditor data={data} production onClose={() => setEditorOpen(false)} onSaved={(next, id) => { setData(next); setEditorOpen(false); open(next, id); }}/> }
    {form && <div className="modal-backdrop"><form className="modal workflow-batch-form" role="dialog" aria-modal="true" aria-labelledby="batch-title" onSubmit={submit} ref={dialogRef} aria-busy={saving}>
      <div className="modal-head"><div><p className="eyebrow">제조 기록</p><h2 id="batch-title">제조 배치 만들기</h2></div><button type="button" className="icon-button" aria-label="닫기" disabled={saving} onClick={closeForm}>×</button></div>
      {message && <div id="batch-form-error" ref={errorRef} tabIndex={-1} className="notice error" role="alert">{message}</div>}
      <p className="workflow-batch-intro">재료를 사용한 날에 저장하세요. 원재료는 저장 즉시 차감되고, 완성품은 ‘사용 가능’ 상태일 때 재고에 추가됩니다.</p>
      <fieldset className="editor-fields" disabled={saving}>
        <section className="workflow-form-section"><h3>무엇을 만드나요?</h3><div className="form-grid">
          <label>완성 품목<select value={form.outputMaterialId} onChange={event => setForm({ ...form, outputMaterialId: event.target.value, ingredients: form.ingredients.map(line => line.materialId === event.target.value ? { materialId: "", quantity: "" } : line) })}>{outputs.map(row => <option key={valueOf(row, "materialId")} value={valueOf(row, "materialId")}>{row.name}</option>)}</select></label>
          <label>레시피 버전<input value={form.recipeVersion} onChange={event => setForm({ ...form, recipeVersion: event.target.value })}/></label>
          <label><span className="workflow-label-row">제조/발효 시작일 <small className="workflow-required" aria-hidden="true">필수</small></span><input type="date" required value={form.startedAt} onChange={event => setForm({ ...form, startedAt: event.target.value })}/></label>
        </div></section>
        <section className="workflow-form-section"><h3>실제 투입 원재료</h3><p>재료가 없거나 재고가 부족하면 <Link href="/inventory/">품목·재고</Link>에서 원재료 등록과 입고를 먼저 기록해 주세요.</p>
          {form.ingredients.map((line, index) => <div className="workflow-ingredient-row" key={index}><div className="form-grid">
            <label>원재료 {index + 1}<select value={line.materialId} onChange={event => setForm({ ...form, ingredients: form.ingredients.map((item, i) => i === index ? { ...item, materialId: event.target.value } : item) })}><option value="">원재료 선택</option>{data.materials.filter(row => row.active !== false && row.materialId !== form.outputMaterialId).map(row => <option key={valueOf(row, "materialId")} value={valueOf(row, "materialId")}>{row.name} ({row.unit})</option>)}</select></label>
            <label>투입량 {line.materialId && `(${data.materials.find(row => row.materialId === line.materialId)?.unit})`}<input type="number" min="0.01" step="0.01" value={line.quantity} onChange={event => setForm({ ...form, ingredients: form.ingredients.map((item, i) => i === index ? { ...item, quantity: event.target.value } : item) })}/></label>
            <button type="button" className="button secondary compact workflow-remove-ingredient" aria-label={`원재료 ${index + 1}행 삭제`} onClick={() => setForm({ ...form, ingredients: form.ingredients.filter((_, i) => i !== index) })}>이 원재료 행 삭제</button>
          </div></div>)}
          <button type="button" className="button secondary" onClick={() => setForm({ ...form, ingredients: [...form.ingredients, { materialId: "", quantity: "" }] })}><Plus size={15}/>원재료 추가</button>
        </section>
        <section className="workflow-form-section"><h3>제조량과 완료 상태</h3><div className="form-grid">
          <label>상태<select value={form.status} onChange={event => setForm({ ...form, status: event.target.value as Form["status"] })}><option>제조·발효 중</option><option>사용 가능</option></select></label>
          <label><span className="workflow-label-row">예상 생산량 ({outputUnit}) <small className="workflow-required" aria-hidden="true">필수</small></span><input type="number" min="0.01" step="0.01" value={form.plannedYield} onChange={event => setForm({ ...form, plannedYield: event.target.value })}/></label>
          <label>실제 생산량 ({outputUnit})<input type="number" min="0.01" step="0.01" required={form.status === "사용 가능"} disabled={form.status !== "사용 가능"} placeholder="완료 시 측정한 양" value={form.actualYield} onChange={event => setForm({ ...form, actualYield: event.target.value })}/><small>{form.status === "사용 가능" ? "사용 가능으로 저장할 때 필수입니다." : "제조가 끝나면 실제 측정한 양을 입력합니다."}</small></label>
          <label>완료일 (선택)<input type="date" value={form.completedAt} onChange={event => setForm({ ...form, completedAt: event.target.value })}/></label>
          <label>사용기한 (선택)<input type="date" value={form.expiryDate} onChange={event => setForm({ ...form, expiryDate: event.target.value })}/></label>
        </div></section>
        <section className="workflow-form-section"><h3>보관·메모 <small className="workflow-required">선택</small></h3><div className="form-grid"><label>보관 위치<input value={form.location} onChange={event => setForm({ ...form, location: event.target.value })}/></label><label>메모<input value={form.memo} onChange={event => setForm({ ...form, memo: event.target.value })}/></label></div></section>
      </fieldset>
      <div className="modal-actions"><button type="button" className="button secondary" disabled={saving} onClick={closeForm}>취소</button><button className="button primary" disabled={saving}>{saving ? "저장 중…" : "제조 기록 저장"}</button></div>
    </form></div>}
    {completion && <div className="modal-backdrop"><form className="modal" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="batch-complete-title" aria-busy={saving} onSubmit={makeAvailable}>
      <div className="modal-head"><h2 id="batch-complete-title">완성량 확인</h2><button type="button" className="icon-button" aria-label="닫기" disabled={saving} onClick={closeForm}>×</button></div>
      <div className="workflow-batch-context"><strong>{outputName(completion.batch)}</strong><small>배치 {completion.batch.batchId}</small><p>실제로 측정한 완성량을 입력하세요. 오늘 날짜로 완성품 재고에 추가하며 원재료는 다시 차감하지 않습니다.</p></div>
      {message && <div id="batch-complete-error" ref={errorRef} tabIndex={-1} className="notice error" role="alert">{message}</div>}
      <div className="form-grid one workflow-single-field"><label><span className="workflow-label-row">실제 생산량 ({completion.batch.unit}) <small className="workflow-required" aria-hidden="true">필수</small></span><span className="workflow-amount-field"><input data-autofocus type="number" min="0.01" step="0.01" required disabled={saving} aria-label={`실제 생산량 (${completion.batch.unit})`} aria-describedby={`batch-complete-help${message ? " batch-complete-error" : ""}`} value={completion.actual} onChange={event => setCompletion({ ...completion, actual: event.target.value })}/><span aria-hidden="true">{completion.batch.unit}</span></span></label></div>
      <p className="workflow-form-note" id="batch-complete-help">예상 생산량: {qty(numberOf(completion.batch, "plannedYield"), valueOf(completion.batch, "unit"))} · 실제 완성량을 직접 입력해 주세요.</p>
      <div className="modal-actions"><button type="button" className="button secondary" disabled={saving} onClick={closeForm}>취소</button><button className="button primary" disabled={saving}>{saving ? "저장 중…" : "완성량 확정"}</button></div>
    </form></div>}
  </section>;
}
