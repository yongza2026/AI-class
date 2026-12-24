"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import { KeyRound, LogIn } from "lucide-react";
import { getSupabase } from "@/lib/supabase/client";
import { authErrorMessage } from "@/lib/supabase/authErrors";

export function LoginScreen({ onSignedIn }: { onSignedIn: () => Promise<void> }) {
  const [email, setEmail] = useState("yong201712@gmail.com");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const submitting = useRef(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true; setBusy(true); setMessage("");
    try {
      const supabase = getSupabase();
      const normalizedEmail = email.trim().toLowerCase();
      const result = mode === "login"
        ? await supabase.auth.signInWithPassword({ email: normalizedEmail, password })
        : await supabase.auth.signUp({ email: normalizedEmail, password, options: { emailRedirectTo: window.location.origin } });
      if (result.error) throw result.error;
      if (mode === "signup" && !result.data.session) {
        setMessage("가입 확인 메일을 확인해 주세요. 메일의 인증 링크를 누른 뒤 로그인할 수 있습니다. 매장 이용 권한은 승인된 이메일 또는 관리자 승인에 따라 부여됩니다.");
        setPassword(""); setMode("login"); return;
      }
      await onSignedIn();
    } catch (error) {
      setMessage(authErrorMessage(error));
    } finally {
      submitting.current = false; setBusy(false);
    }
  }

  async function sendPasswordReset() {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) { setMessage("이메일을 먼저 입력해 주세요."); return; }
    if (submitting.current) return;
    submitting.current = true; setBusy(true); setMessage("");
    try {
      const { error } = await getSupabase().auth.resetPasswordForEmail(normalizedEmail, { redirectTo: window.location.origin });
      if (error) throw error;
      setMessage("등록된 이메일이면 비밀번호 재설정 메일이 전송됩니다. 메일의 링크를 눌러 새 비밀번호를 정해 주세요.");
    } catch (error) { setMessage(authErrorMessage(error)); }
    finally { submitting.current = false; setBusy(false); }
  }

  return <main className="login-page"><section className="login-card">
    <Image src="/poco-logo.svg" width={180} height={54} alt="POCO" priority/>
    <p className="eyebrow">POCO OPERATIONS</p><h1>{mode === "login" ? "매장 운영자료 로그인" : "매장 계정 만들기"}</h1>
    <p>승인된 계정만 판매·원가·재고·비용 자료를 함께 사용할 수 있습니다.</p>
    {mode === "signup" && <p>가입 후 이메일 인증이 필요합니다. 계정 생성만으로 관리자 권한이 부여되지는 않습니다.</p>}
    {message && <div className="notice info" role="status"><span>{message}</span></div>}
    <form onSubmit={submit} className="login-form">
      <label>이메일<input type="email" required disabled={busy} autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)}/></label>
      <label>비밀번호<input type="password" required disabled={busy} minLength={8} autoComplete={mode === "login" ? "current-password" : "new-password"} value={password} onChange={(event) => setPassword(event.target.value)}/></label>
      <button className="button primary" disabled={busy}><LogIn size={17}/>{busy ? "확인 중…" : mode === "login" ? "로그인" : "계정 만들기"}</button>
    </form>
    {mode === "login" && <button className="text-button" type="button" disabled={busy} onClick={() => void sendPasswordReset()}>비밀번호를 잊으셨나요?</button>}
    <button className="text-button" type="button" disabled={busy} onClick={() => { setMode(mode === "login" ? "signup" : "login"); setMessage(""); }}>{mode === "login" ? "처음 사용하는 매장 계정 만들기" : "이미 계정이 있으면 로그인"}</button>
  </section></main>;
}

export function PasswordRecoveryScreen({ onComplete }: { onComplete: (password: string) => Promise<void> }) {
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const submitting = useRef(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault(); setMessage("");
    if (submitting.current) return;
    if (password.length < 8) { setMessage("비밀번호는 8자 이상으로 입력해 주세요."); return; }
    if (password !== confirmation) { setMessage("두 비밀번호가 서로 다릅니다."); return; }
    submitting.current = true; setBusy(true);
    try { await onComplete(password); }
    catch (error) { setMessage(authErrorMessage(error, "비밀번호를 변경하지 못했습니다. 재설정 메일의 링크를 다시 확인해 주세요.")); }
    finally { submitting.current = false; setBusy(false); }
  }

  return <main className="login-page"><section className="login-card">
    <Image src="/poco-logo.svg" width={180} height={54} alt="POCO" priority/>
    <KeyRound size={28}/>
    <p className="eyebrow">POCO OPERATIONS</p><h1>새 비밀번호 설정</h1>
    <p>앞으로 로그인할 비밀번호를 8자 이상으로 입력해 주세요.</p>
    {message && <div className="notice info" role="status"><span>{message}</span></div>}
    <form onSubmit={submit} className="login-form">
      <label>새 비밀번호<input type="password" required disabled={busy} minLength={8} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)}/></label>
      <label>새 비밀번호 확인<input type="password" required disabled={busy} minLength={8} autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)}/></label>
      <button className="button primary" disabled={busy}><KeyRound size={17}/>{busy ? "변경 중…" : "비밀번호 변경"}</button>
    </form>
  </section></main>;
}

export function AuthRetryScreen({ message, onRetry, onSignOut }: { message: string; onRetry: () => Promise<void>; onSignOut: () => Promise<void> }) {
  return <main className="login-page"><section className="login-card">
    <Image src="/poco-logo.svg" width={180} height={54} alt="POCO" priority/>
    <h1>연결 상태를 다시 확인해 주세요</h1>
    <div className="notice error" role="status"><span>{message}</span></div>
    <p>로그인과 매장 자료 확인이 완료되면 업무 화면을 다시 열 수 있습니다.</p>
    <button className="button primary" onClick={() => void onRetry()}>연결 다시 확인</button>
    <button className="button secondary" onClick={() => void onSignOut()}>로그아웃 후 다시 로그인</button>
  </section></main>;
}
