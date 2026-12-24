export class StoreAccessDeniedError extends Error {
  constructor() {
    super("이 계정에 허용된 매장이 없습니다. 관리자에게 사용자 등록을 요청해 주세요.");
    this.name = "StoreAccessDeniedError";
  }
}

export function isMissingAuthSession(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const value = error as { name?: string; code?: string };
  return value.name === "AuthSessionMissingError" || value.code === "session_not_found";
}

export function authErrorMessage(error: unknown, fallback = "요청을 완료하지 못했습니다. 잠시 후 다시 시도해 주세요."): string {
  if (!error || typeof error !== "object") return fallback;
  const value = error as { message?: string; code?: string; status?: number; name?: string };
  const message = value.message ?? "";
  if (value.code === "invalid_credentials" || /invalid login credentials/i.test(message)) return "이메일 또는 비밀번호가 맞지 않습니다.";
  if (value.code === "email_not_confirmed" || /email not confirmed/i.test(message)) return "이메일 인증이 필요합니다. 가입 확인 메일의 링크를 누른 뒤 로그인해 주세요.";
  if (value.code === "user_already_exists" || /already registered/i.test(message)) return "이미 등록된 이메일입니다. 로그인하거나 비밀번호 재설정을 이용해 주세요.";
  if (value.status === 429 || /rate limit|too many requests/i.test(message)) return "요청이 잠시 많아 처리가 지연됩니다. 잠시 기다린 뒤 다시 시도해 주세요.";
  if (value.code === "weak_password" || /password.*(?:least|weak)/i.test(message)) return "비밀번호가 보안 기준에 맞지 않습니다. 8자 이상으로 더 안전한 비밀번호를 입력해 주세요.";
  if (value.code === "same_password") return "현재 비밀번호와 다른 새 비밀번호를 입력해 주세요.";
  if (isMissingAuthSession(error)) return "로그인 상태를 확인할 수 없습니다. 다시 로그인해 주세요.";
  if (value.name === "AuthRetryableFetchError" || value.status === 0 || (value.status != null && value.status >= 500) || /fetch|network|load failed|timeout|timed out|연결/i.test(message)) {
    return "인증 서버에 연결하지 못했습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요. 계속되면 잠시 후 다시 접속해 주세요.";
  }
  return fallback;
}
