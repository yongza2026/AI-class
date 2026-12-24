"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { clearDatasetSessionCache, readSummary, storageAvailable } from "@/lib/data/database";
import type { DatasetSummary } from "@/lib/data/types";
import { cloudConfigured, getStoreAccess, getSupabase, type StoreAccess } from "@/lib/supabase/client";
import { authErrorMessage, isMissingAuthSession, StoreAccessDeniedError } from "@/lib/supabase/authErrors";

type DataContextValue = { summary: DatasetSummary | null; loading: boolean; supported: boolean; cloud: boolean; userEmail: string | null; access: StoreAccess | null; authError: string; authFailure: "retry" | "access" | null; passwordRecovery: boolean; refresh: () => Promise<void>; reloadAuth: () => Promise<void>; finishPasswordRecovery: (password: string) => Promise<void>; signOut: () => Promise<void> };
const DataContext = createContext<DataContextValue | null>(null);

export function DataProvider({ children }: { children: React.ReactNode }) {
  const [summary, setSummary] = useState<DatasetSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [supported, setSupported] = useState(true);
  const cloud = cloudConfigured();
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [access, setAccess] = useState<StoreAccess | null>(null);
  const [authError, setAuthError] = useState("");
  const [authFailure, setAuthFailure] = useState<"retry" | "access" | null>(null);
  const [passwordRecovery, setPasswordRecovery] = useState(false);
  const authSequence = useRef(0);
  const verifiedUserId = useRef<string | null>(null);
  const invalidateAuth = useCallback(() => { ++authSequence.current; }, []);
  const refresh = useCallback(async () => { setSummary(await readSummary()); }, []);
  const reloadAuth = useCallback(async () => {
    const sequence = ++authSequence.current;
    setLoading(true); setAuthError(""); setAuthFailure(null);
    try {
      if (!cloud) { const ok = await storageAvailable(); setSupported(ok); if (ok) await refresh(); return; }
      const supabase = getSupabase(); const { data, error } = await supabase.auth.getUser();
      if (sequence !== authSequence.current) return;
      if (error && !isMissingAuthSession(error)) throw error;
      setUserEmail(data.user?.email ?? null);
      if (!data.user) { verifiedUserId.current = null; clearDatasetSessionCache(); setAccess(null); setSummary(null); return; }
      if (verifiedUserId.current !== data.user.id) {
        verifiedUserId.current = data.user.id; clearDatasetSessionCache(); setAccess(null); setSummary(null);
      }
      const nextAccess = await getStoreAccess();
      const nextSummary = await readSummary();
      if (sequence !== authSequence.current) return;
      setAccess(nextAccess); setSummary(nextSummary);
    } catch (error) {
      if (sequence !== authSequence.current) return;
      if (error instanceof StoreAccessDeniedError) {
        setAccess(null); setSummary(null); setAuthFailure("access"); setAuthError(error.message);
      } else {
        // Keep the last confirmed snapshot; the retry gate blocks business screens until revalidation.
        setAuthFailure("retry"); setAuthError(authErrorMessage(error, "로그인 또는 매장 자료 연결을 확인하지 못했습니다. 잠시 후 다시 확인해 주세요."));
      }
    }
    finally { if (sequence === authSequence.current) setLoading(false); }
  }, [cloud, refresh]);
  const finishPasswordRecovery = useCallback(async (password: string) => {
    const { error } = await getSupabase().auth.updateUser({ password });
    if (error) throw error;
    window.history.replaceState(null, "", window.location.pathname);
    setPasswordRecovery(false);
    await reloadAuth();
  }, [reloadAuth]);
  const signOut = useCallback(async () => {
    try {
      if (cloud) { const { error } = await getSupabase().auth.signOut(); if (error) throw error; }
      ++authSequence.current; verifiedUserId.current = null; clearDatasetSessionCache();
      for (let index=sessionStorage.length-1;index>=0;index-=1){const key=sessionStorage.key(index);if(key?.startsWith("poco-expense-unlocked:"))sessionStorage.removeItem(key)}
      setUserEmail(null); setAccess(null); setSummary(null); setAuthError(""); setAuthFailure(null); setPasswordRecovery(false); setLoading(false);
    } catch (error) { setAuthFailure("retry"); setAuthError(authErrorMessage(error, "로그아웃을 완료하지 못했습니다. 다시 시도해 주세요.")); }
  }, [cloud]);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (new URLSearchParams(window.location.hash.slice(1)).get("type") === "recovery") setPasswordRecovery(true);
      void reloadAuth();
    }, 0);
    if (!cloud) return () => window.clearTimeout(timer);
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const { data } = getSupabase().auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") setPasswordRecovery(true);
      if (event === "SIGNED_OUT" || (session?.user.id && session.user.id !== verifiedUserId.current)) {
        ++authSequence.current; clearDatasetSessionCache(); setLoading(true); setAccess(null); setSummary(null);
        if (event === "SIGNED_OUT") { verifiedUserId.current = null; setUserEmail(null); }
      }
      // Supabase holds an auth lock during this callback; query only after it returns.
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => { void reloadAuth(); }, 0);
    });
    return () => { window.clearTimeout(timer); clearTimeout(retryTimer); invalidateAuth(); data.subscription.unsubscribe(); };
  }, [cloud, reloadAuth, invalidateAuth]);
  const value = useMemo(() => ({ summary, loading, supported, cloud, userEmail, access, authError, authFailure, passwordRecovery, refresh, reloadAuth, finishPasswordRecovery, signOut }), [summary, loading, supported, cloud, userEmail, access, authError, authFailure, passwordRecovery, refresh, reloadAuth, finishPasswordRecovery, signOut]);
  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

export function useCafeData() {
  const value = useContext(DataContext);
  if (!value) throw new Error("DataProvider가 필요합니다.");
  return value;
}
