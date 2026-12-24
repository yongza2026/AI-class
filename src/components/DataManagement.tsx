"use client";

import { useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Database, Download, FileJson, FileSpreadsheet, Trash2, Upload } from "lucide-react";
import { useCafeData } from "./DataProvider";
import { createBackup, parseBackup } from "@/lib/data/backup";
import { clearDatasetSessionCache, clearSampleDataset, readDataset, replaceDataset } from "@/lib/data/database";
import { downloadBlob, downloadExcelTemplate, parseExcel } from "@/lib/data/excel";
import { normalizeExternalJson } from "@/lib/data/normalize";
import { validateDataset } from "@/lib/data/schema";
import type { CafeDataset, ImportIssue } from "@/lib/data/types";

type Pending = { kind: "엑셀 가져오기" | "JSON 복원"; data: CafeDataset; ignored?: string[] };

export function DataManagement() {
  const { summary, supported, cloud, access, refresh } = useCafeData();
  const canReplace=!cloud || access?.role === "owner";
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "success" | "error" | "info"; text: string } | null>(null);
  const [issues, setIssues] = useState<ImportIssue[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const excelRef = useRef<HTMLInputElement>(null);
  const jsonRef = useRef<HTMLInputElement>(null);

  async function loadSample() {
    if(cloud){setMessage({kind:"error",text:"샘플은 별도의 로컬 연습 환경에서만 사용할 수 있습니다."});return;}
    if (summary) {
      if (!confirm("현재 자료 전체가 샘플로 교체됩니다. 계속할까요?")) return;
      if (!confirm("기존 자료는 되돌릴 수 없습니다. 백업했는지 확인하고 정말 교체할까요?")) return;
    }
    await run(async () => {
      const response = await fetch("/sample/prep-cafe-v3.1.json");
      if (!response.ok) throw new Error("샘플 파일을 읽지 못했습니다.");
      const checked = validateDataset(normalizeExternalJson(await response.json()));
      if (!checked.data) { setIssues(checked.issues); throw new Error("샘플 자료 검사에 실패했습니다."); }
      await replaceDataset(checked.data);
      await refreshAfterChange("프렙 카페 가상 샘플을 저장했습니다. 실제 매장 자료가 아닙니다.");
    });
  }

  async function onExcel(file?: File) {
    if (!file) return;
    setBusy(true); setIssues([]); setPending(null); setMessage({ kind: "info", text: "엑셀 전체 자료를 검사하고 있습니다…" });
    try {
    const result = await parseExcel(file);
    setBusy(false);
    if (!result.data) { setIssues(result.issues); setMessage({ kind: "error", text: `오류 ${result.issues.length}건이 있어 기존 자료는 변경하지 않았습니다.` }); return; }
    setPending({ kind: "엑셀 가져오기", data: result.data, ignored: result.ignoredSheets });
    setMessage({ kind: "info", text: `검사를 통과했습니다. ${result.data.sales.length.toLocaleString()}건의 판매기록을 포함한 전체 자료를 확인 후 교체할 수 있습니다.` });
    }catch(error){setMessage({kind:"error",text:error instanceof Error?error.message:"엑셀 파일을 읽지 못했습니다."});}finally{setBusy(false);}
  }

  async function onRestore(file?: File) {
    if (!file) return;
    setBusy(true); setIssues([]); setPending(null);
    try {
      if (!file.name.toLowerCase().endsWith(".json")) throw new Error(".json 백업 파일만 선택해 주세요.");
      const parsed = JSON.parse(await file.text());
      const checked = parseBackup(parsed);
      if (!checked.data) { setIssues(checked.issues); setMessage({ kind: "error", text: "백업 파일을 복원할 수 없어 기존 자료는 변경하지 않았습니다." }); return; }
      setPending({ kind: "JSON 복원", data: checked.data });
      setMessage({ kind: "info", text: `백업 검사를 통과했습니다. 전체 ${Object.values(checked.data).filter(Array.isArray).reduce((sum, rows) => sum + rows.length, 0).toLocaleString()}건을 확인 후 복원할 수 있습니다.` });
    } catch (error) { setMessage({ kind: "error", text: error instanceof Error ? error.message : "백업 파일을 읽지 못했습니다." }); }
    finally { setBusy(false); }
  }

  async function commitPending() {
    if (!canReplace || busy || !pending || !confirm(`${pending.kind}을 실행하면 현재 자료 전체가 교체됩니다. 실행할까요?`)) return;
    await run(async () => {
      await replaceDataset(pending.data);
      setPending(null);
      await refreshAfterChange(`${pending.kind}으로 저장소의 전체 자료를 교체했습니다.${pending.ignored?.length ? ` 무시한 추가 시트: ${pending.ignored.join(", ")}` : ""}`);
    });
  }

  async function backup() {
    if(!canReplace){setMessage({kind:"error",text:"전체 백업은 관리자만 내려받을 수 있습니다."});return;}
    await run(async () => {
      clearDatasetSessionCache();
      const data = await readDataset(); if (!data) throw new Error("백업할 자료가 없습니다.");
      const envelope = createBackup(data); const now = new Date();
      const date = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(now).replaceAll("-", "");
      const time = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false }).format(now).replace(":", "");
      downloadBlob(new Blob([JSON.stringify(envelope)], { type: "application/json" }), `카페운영_전체백업_${date}_${time}.json`);
      setMessage({ kind: "success", text: "전체 JSON 백업을 내려받았습니다. 파일은 암호화되지 않으므로 안전한 곳에 보관하세요." });
    });
  }

  async function removeSample() {
    if (!summary?.dataClass.includes("샘플")) return;
    if (!confirm(`${cloud ? "공용 저장소" : "이 브라우저"}에 저장된 가상 샘플 자료를 삭제할까요?`)) return;
    if (!confirm("샘플에서 직접 추가하거나 수정한 기록도 함께 삭제됩니다. 정말 삭제할까요?")) return;
    await run(async () => {
      await clearSampleDataset();
      await refreshAfterChange("가상 샘플 자료를 삭제했습니다. 이제 실제 매장 자료를 가져올 수 있습니다.");
    });
  }

  async function refreshAfterChange(successText: string) {
    try {
      await refresh();
      setMessage({ kind: "success", text: successText });
    } catch {
      setMessage({ kind: "error", text: `${successText} 저장소 변경은 완료되었지만 화면 갱신에 실패해 이전 정보가 보일 수 있습니다. 같은 작업을 다시 실행하지 말고 페이지를 새로고침해 최신 자료를 확인해 주세요.` });
    }
  }

  async function run(action: () => Promise<void>) {
    setBusy(true); setIssues([]); setPending(null);
    try { await action(); } catch (error) { setMessage({ kind: "error", text: error instanceof Error ? error.message : "처리 결과를 확인하지 못했습니다. 최신 자료를 확인한 후 다시 시도해 주세요." }); }
    finally { setBusy(false); }
  }

  return <section className="page"><div className="page-heading"><div><p className="eyebrow">저장 · 가져오기 · 복구</p><h1>데이터 관리</h1><p>{cloud ? "자료는 로그인한 POCO 구성원이 함께 사용하는 공용 저장소에 저장합니다." : "자료는 서버로 보내지 않고 현재 브라우저에만 저장합니다."}</p></div><span className={`badge ${summary ? "verified" : "pending"}`}>{summary ? "저장된 자료 있음" : "자료 준비 필요"}</span></div>
    {!supported && <div className="notice error"><AlertTriangle/><div><strong>이 브라우저에서는 저장소를 사용할 수 없습니다</strong><span>시크릿 모드를 끄거나 최신 Chrome·Edge에서 다시 열어 주세요.</span></div></div>}
    {summary && <div className="notice success"><CheckCircle2/><div><strong>{summary.storeName} · {summary.dataClass}</strong><span>기준일 {summary.asOf} · 전체 {summary.totalRecords.toLocaleString()}건 · 저장 완료된 자료 기준입니다.</span></div></div>}
    {message && <div role="status" className={`notice ${message.kind}`}><div><strong>{message.kind === "success" ? "완료" : message.kind === "error" ? "확인 필요" : "검사 결과"}</strong><span>{message.text}</span></div></div>}
    {pending && <div className="confirm-panel"><div><strong>{pending.kind} 준비 완료</strong><p>현재 자료 전체가 교체됩니다. 일부 자료만 합치지는 않습니다.</p></div><div className="actions"><button className="button secondary" onClick={() => { setPending(null); setMessage(null); }}>취소</button><button className="button danger" disabled={busy || !canReplace} onClick={commitPending}>전체 교체 확인</button></div></div>}
    <section aria-labelledby="data-downloads">
      <div className="section-heading"><h2 id="data-downloads">백업과 양식</h2></div>
      <div className="action-grid">
        <ActionCard icon={FileSpreadsheet} title="엑셀 입력 양식" text="정해진 12개 시트의 빈 양식을 내려받습니다."><button disabled={busy} className="button secondary" onClick={() => run(downloadExcelTemplate)}><Download size={16}/>엑셀 양식 다운로드</button></ActionCard>
        <ActionCard icon={FileJson} title="JSON 전체 백업" text="관리자가 최신 공용 자료 전체를 새로 조회해 사본을 내려받습니다."><button disabled={busy || !summary || !canReplace} className="button secondary" onClick={backup}><Download size={16}/>전체 백업 다운로드</button></ActionCard>
      </div>
    </section>
    <section aria-labelledby="data-replace">
      <div className="section-heading"><div><h2 id="data-replace">자료 가져오기와 전체 교체</h2><p>{cloud ? "실행하면 공용 자료에 반영됩니다. 먼저 현재 자료를 백업하세요." : "실행하면 이 브라우저의 자료에 반영됩니다."}</p></div></div>
      <div className="action-grid">
      <ActionCard icon={FileSpreadsheet} title="엑셀 전체 가져오기" text="파일을 검사한 뒤 확인하면 현재 자료 전체를 교체합니다."><button disabled={busy || !canReplace} className="button secondary" onClick={() => excelRef.current?.click()}><Upload size={16}/>엑셀 전체 가져오기</button><input ref={excelRef} hidden type="file" accept=".xlsx" onChange={(e) => { void onExcel(e.target.files?.[0]); e.currentTarget.value = ""; }}/></ActionCard>
      <ActionCard icon={FileJson} title="JSON 전체 복원" text="확인하면 현재 자료 전체가 백업 파일의 내용으로 바뀝니다."><button disabled={busy || !canReplace} className="button secondary" onClick={() => jsonRef.current?.click()}><Upload size={16}/>JSON 전체 복원</button><input ref={jsonRef} hidden type="file" accept="application/json,.json" onChange={(e) => { void onRestore(e.target.files?.[0]); e.currentTarget.value = ""; }}/></ActionCard>
      <ActionCard icon={Database} title="가상 샘플" text={cloud?"공용 운영 자료 보호를 위해 샘플 교체는 로컬 연습 환경에서만 제공합니다.":"프렙 카페 예시 자료로 저장·가져오기·백업 흐름을 확인합니다."}><span className="badge pending">실제 매장 자료 아님</span><button disabled={busy || !supported || cloud} className="button primary" onClick={loadSample}>{summary ? "샘플로 전체 교체" : "샘플 불러오기"}</button></ActionCard>
      {summary?.dataClass.includes("샘플") && <ActionCard icon={Trash2} title="샘플 자료 삭제" text="저장된 가상 샘플 전체를 지우고 빈 상태로 시작합니다."><span className="badge pending">샘플에서 수정한 기록도 삭제</span><button disabled={busy || (cloud && access?.role !== "owner")} className="button danger" onClick={removeSample}><Trash2 size={16}/>샘플 자료 삭제</button></ActionCard>}
      </div>
    </section>
    {issues.length > 0 && <div className="card error-list"><h2>고쳐야 할 항목 ({issues.length}건)</h2><p>한 건이라도 오류가 있으면 기존 자료를 전혀 바꾸지 않습니다.</p><div className="table-wrap"><table><thead><tr><th>시트</th><th>행</th><th>열</th><th>입력값</th><th>이유</th></tr></thead><tbody>{issues.map((issue,index)=><tr key={index}><td>{issue.sheet}</td><td>{issue.row ?? "-"}</td><td>{issue.column ?? "-"}</td><td>{issue.value == null ? "-" : String(issue.value)}</td><td>{issue.message}</td></tr>)}</tbody></table></div></div>}
    <div className="security-note"><ShieldIcon/><div><strong>백업 안내</strong><p>브라우저 자료 삭제나 기기 고장 때는 자동 복구되지 않습니다. 작업 후 JSON 백업을 내려받으세요. 백업은 평문이므로 공개 저장소나 공유 폴더에 올리지 마세요.</p></div></div>
  </section>;
}

function ActionCard({ icon: Icon, title, text, children }: { icon: typeof FileJson; title: string; text: string; children: React.ReactNode }) { return <article className="action-card"><div className="action-icon"><Icon size={22}/></div><h2>{title}</h2><p>{text}</p><div className="actions vertical">{children}</div></article>; }
function ShieldIcon() { return <CheckCircle2 size={22}/>; }
