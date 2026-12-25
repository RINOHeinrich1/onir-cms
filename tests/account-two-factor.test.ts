import { describe, expect, it } from "vitest";
import { parseAccountTwoFactorCommand } from "@/domain/account-two-factor";
import { effectiveTwoFactorRequired } from "@/domain/entities/app-user-auth";
import { parseTemplateAction } from "@/domain/template-contract";

describe("ADR-0197 M04 — contrat de sécurité personnel", () => {
  it.each([
    [false, false, false],
    [false, true, true],
    [true, false, true],
    [true, true, true],
  ])("policy %s / personal %s -> %s", (project, personal, expected) => {
    expect(
      effectiveTwoFactorRequired(
        { registrationRequiresApproval: false, registrationTwoFactorRequired: project },
        personal,
      ),
    ).toBe(expected);
  });
  it("only exposes resend of an auth challenge and parameterless security opening to the template", () => {
    expect(
      parseTemplateAction({ action: "resendAuthOtp", payload: { challengeId: "abc" } }),
    ).toEqual({ ok: true, value: { action: "resendAuthOtp", payload: { challengeId: "abc" } } });
    expect(
      parseTemplateAction({
        action: "resendAuthOtp",
        payload: { challengeId: "abc", code: "123456" },
      }).ok,
    ).toBe(false);
    expect(
      parseTemplateAction({ action: "openAccountSecurity", payload: { currentPassword: "test" } })
        .ok,
    ).toBe(false);
  });
  const challengeId = "11111111-2222-4333-8444-555555555555";
  it("accepts only explicit operations, with exact inputs and a boolean preference", () => {
    expect(
      parseAccountTwoFactorCommand({ action: "start", enable: false, currentPassword: "password" }),
    ).toEqual({ action: "start", enable: false, currentPassword: "password" });
    expect(parseAccountTwoFactorCommand({ action: "resend", challengeId })).toEqual({
      action: "resend",
      challengeId,
    });
    expect(
      parseAccountTwoFactorCommand({ action: "confirm", challengeId, code: "000001" }),
    ).toEqual({ action: "confirm", challengeId, code: "000001" });
    for (const input of [
      { action: "start", enable: "false", currentPassword: "password" },
      { action: "start", enable: true, currentPassword: "password", appUserId: "bob" },
      { action: "start", enable: true, currentPassword: "" },
      { action: "confirm", challengeId, code: "one" },
      { action: "confirm", challengeId, code: "123456", enable: false },
      { action: "resend", challengeId: "bad" },
      { action: "resend", challengeId, organizationId: "other" },
      { action: "confirm", challengeId, code: 123456 },
      null,
      [],
    ])
      expect(parseAccountTwoFactorCommand(input)).toBeNull();
  });
});
