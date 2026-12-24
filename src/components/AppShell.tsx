"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BarChart3, Boxes, Calculator, Database, FlaskConical, LogOut, Menu, Plus, ReceiptText, UserCheck, WalletCards, X } from "lucide-react";
import { Suspense, useEffect, useRef, useState } from "react";
import { useCafeData } from "./DataProvider";
import { AuthRetryScreen, LoginScreen, PasswordRecoveryScreen } from "./LoginScreen";
import { AccessRequestGate } from "./AccessRequestGate";
import { SalesWorkspaceNav } from "./SalesWorkspaceNav";
import { BrandMark } from "./BrandMark";

const groups = [
  { label: "매장 운영", links: [["/", "대시보드", BarChart3], ["/sales", "판매 관리", ReceiptText]] },
  { label: "준비와 재고", links: [["/inventory", "품목·재고", Boxes], ["/inventory/batches", "제조 배치", FlaskConical], ["/costs", "구매·원가", Calculator]] },
] as const;

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { summary, supported, cloud, userEmail, access, authError, authFailure, passwordRecovery, loading, reloadAuth, finishPasswordRecovery, signOut } = useCafeData();
  const [menuPath, setMenuPath] = useState<string | null>(null);
  const menuToggle = useRef<HTMLButtonElement>(null);
  const menuOpen = menuPath === pathname;
  const sample = summary?.dataClass.trim() === "가상 매장 샘플";
  const dataLabel = sample ? "샘플 데이터" : summary?.dataClass.trim() === "실제 매장" ? "운영 데이터" : summary ? "자료 유형 미확인" : "저장된 자료 없음";
  const canWrite = !cloud || access?.role === "owner" || access?.role === "editor";
  const roleLabel = !cloud ? "이 기기" : access?.role === "owner" ? "관리자" : access?.role === "editor" ? "운영 직원" : "조회 전용";

  useEffect(() => {
    if (!menuOpen) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuPath(null);
        menuToggle.current?.focus();
      }
    };
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }, [menuOpen]);

  const activeLink = (href: string) => {
    if (href === "/") return pathname === "/";
    if (href === "/sales") return pathname === "/sales" || pathname.startsWith("/sales/") || pathname === "/profitability" || pathname.startsWith("/profitability/");
    if (href === "/inventory") return pathname === "/inventory" || pathname === "/inventory/" || pathname.startsWith("/inventory/items") || pathname.startsWith("/inventory/history") || pathname.startsWith("/inventory/new");
    return pathname === href || pathname.startsWith(`${href}/`);
  };
  const navigation = <>
    {groups.map((group) => <div className="nav-group" key={group.label}>
      <span className="nav-label">{group.label}</span>
      {group.links.map(([href, label, Icon]) => <Link key={href} href={href} className={activeLink(href) ? "active" : ""} aria-current={activeLink(href) ? "page" : undefined} onClick={() => setMenuPath(null)}>
        <Icon size={18} aria-hidden="true"/><span>{label}</span>
      </Link>)}
    </div>)}
    <div className="nav-group">
      <span className="nav-label">{access?.role === "owner" ? "관리자" : "자료 관리"}</span>
      {access?.role === "owner" && <>
        <Link href="/expenses" className={activeLink("/expenses") ? "active" : ""} aria-current={activeLink("/expenses") ? "page" : undefined} onClick={() => setMenuPath(null)}><WalletCards size={18} aria-hidden="true"/><span>운영비용</span></Link>
        <Link href="/admin/access" className={activeLink("/admin/access") ? "active" : ""} aria-current={activeLink("/admin/access") ? "page" : undefined} onClick={() => setMenuPath(null)}><UserCheck size={18} aria-hidden="true"/><span>사용자 승인</span></Link>
      </>}
      <Link href="/data" className={activeLink("/data") ? "active" : ""} aria-current={activeLink("/data") ? "page" : undefined} onClick={() => setMenuPath(null)}><Database size={18} aria-hidden="true"/><span>데이터 관리</span></Link>
    </div>
  </>;

  if (passwordRecovery) return <PasswordRecoveryScreen onComplete={finishPasswordRecovery}/>;
  if (loading) return <main className="login-page"><section className="login-card loading-card" aria-live="polite" aria-busy="true"><BrandMark priority/><p className="eyebrow">OPERATIONS</p><h1>운영 자료를 준비하고 있어요</h1><p>로그인과 저장된 자료를 확인하고 있습니다.</p></section></main>;
  if (cloud && authError && authFailure !== "access") return <AuthRetryScreen message={authError} onRetry={reloadAuth} onSignOut={signOut}/>;
  if (cloud && !userEmail) return <LoginScreen onSignedIn={reloadAuth}/>;
  if (cloud && authError) return <AccessRequestGate authError={authError} onRetry={reloadAuth} onSignOut={signOut}/>;

  return <div className="app-shell">
    <a className="skip-link" href="#workspace-content">본문으로 바로가기</a>
    <aside className="sidebar">
      <Link className="brand" href="/" aria-label="POCO 운영관리"><BrandMark priority/><span className="brand-caption">OPERATIONS <b>02</b></span></Link>
      <nav aria-label="주요 메뉴">{navigation}</nav>
      <div className="side-status">
        <span className="side-status-title"><span className={supported ? "dot ok" : "dot bad"}/>{cloud ? "공용 매장 자료" : supported ? "이 기기에 저장" : "저장 기능 사용 불가"}</span>
        <small>{summary ? `${dataLabel} · ${summary.totalRecords.toLocaleString()}건` : "저장된 자료 없음"}</small>
        <span className="side-role">{roleLabel}</span>
      </div>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <div className="workspace-identity">
          <button ref={menuToggle} className="icon-button mobile-menu-toggle" type="button" aria-label={menuOpen ? "메뉴 닫기" : "메뉴 열기"} aria-expanded={menuOpen} aria-controls="mobile-navigation" onClick={() => setMenuPath(menuOpen ? null : pathname)}>{menuOpen ? <X size={21}/> : <Menu size={21}/>}</button>
          <Link className="mobile-brand" href="/" aria-label="POCO 운영관리" onClick={() => setMenuPath(null)}><BrandMark/></Link>
          <div className="workspace-heading"><strong>매장 운영 <span className="version-label">Workspace 02</span></strong><span className="workspace-data-label">{dataLabel}</span></div>
        </div>
        <div className="top-actions">
          <span className="role-label">{roleLabel}</span>
          {canWrite && <Link className="button primary compact header-sale-action" href="/sales/new"><Plus size={16} aria-hidden="true"/>판매 입력</Link>}
          {canWrite && <Link className="button secondary compact header-inventory-action" href="/inventory/new" aria-label="재고 기록" title="재고 기록"><Boxes size={16} aria-hidden="true"/><span>재고 기록</span></Link>}
          {cloud && <button type="button" className="button secondary compact logout-button" onClick={() => void signOut()} aria-label="로그아웃"><LogOut size={16} aria-hidden="true"/><span>로그아웃</span></button>}
        </div>
      </header>
      <nav id="mobile-navigation" className="mobile-navigation" aria-label="모바일 메뉴" hidden={!menuOpen}>{navigation}<p className="mobile-nav-status">{roleLabel} · {cloud ? "공용 매장 자료" : "이 기기 자료"}</p></nav>
      {sample && <div className="workspace-sample-note"><strong>샘플 데이터</strong><span>연습용 자료를 보고 있습니다.</span></div>}
      <main id="workspace-content" tabIndex={-1}><Suspense fallback={null}><SalesWorkspaceNav/></Suspense>{children}</main>
    </div>
  </div>;
}
