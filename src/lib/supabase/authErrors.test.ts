import { describe, expect, it } from "vitest";
import { authErrorMessage, isMissingAuthSession } from "./authErrors";

describe("auth error feedback", () => {
  it.each([new TypeError("Failed to fetch"), { name: "AuthRetryableFetchError" }, { status: 503, message: "upstream unavailable" }])("explains retryable failures without raw backend details", error => {
    expect(authErrorMessage(error)).toContain("인증 서버에 연결하지 못했습니다");
    expect(authErrorMessage(error)).not.toContain("Failed to fetch");
  });
  it("distinguishes credentials, email confirmation, and rate limits", () => {
    expect(authErrorMessage({ code: "invalid_credentials" })).toContain("비밀번호가 맞지 않습니다");
    expect(authErrorMessage({ code: "email_not_confirmed" })).toContain("이메일 인증이 필요합니다");
    expect(authErrorMessage({ status: 429 })).toContain("잠시 기다린 뒤");
  });
  it("does not expose unknown internal messages", () => {
    expect(authErrorMessage(new Error("internal database detail"), "다시 확인해 주세요.")).toBe("다시 확인해 주세요.");
  });
  it("does not treat a failed network request as a signed out session", () => {
    expect(isMissingAuthSession(new TypeError("Failed to fetch"))).toBe(false);
    expect(isMissingAuthSession({ name: "AuthSessionMissingError" })).toBe(true);
  });
});
