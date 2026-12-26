import { describe, expect, it } from "vitest";
import { parseAccountPasswordChange } from "@/domain/account-password";
import { parseTemplateAction } from "@/domain/template-contract";
import {
  hashAppUserPassword,
  verifyAppUserPassword,
} from "@/infrastructure/auth/app-user-password";
import { requestAccountPassword } from "@/lib/account-password-client";

const change = { currentPassword: "Current-long-password!", newPassword: "New-long-password!" };
describe("ADR-0197 M03 — mot de passe", () => {
  it("only accepts current/new secrets and existing password policy", () => {
    expect(parseAccountPasswordChange(change)).toEqual(change);
    for (const input of [
      { ...change, newPassword: "short" },
      { ...change, newPassword: change.currentPassword },
      { ...change, currentPassword: "" },
      { ...change, currentPassword: "x".repeat(201) },
      { ...change, newPassword: "x".repeat(201) },
      { ...change, appUserId: "bob" },
      { ...change, credentialVersion: 1 },
      { ...change, email: "person@example.test" },
      null,
      [],
    ])
      expect(parseAccountPasswordChange(input)).toBeNull();
  });
  it("passwords use the existing salted hash", () => {
    const hash = hashAppUserPassword(change.newPassword);
    expect(hash).not.toContain(change.newPassword);
    expect(verifyAppUserPassword(change.newPassword, hash)).toBe(true);
    expect(verifyAppUserPassword(change.currentPassword, hash)).toBe(false);
  });
  it("iframe may open the host form, not send a password", () => {
    expect(parseTemplateAction({ action: "openAccountSecurity" })).toEqual({
      ok: true,
      value: { action: "openAccountSecurity" },
    });
    expect(parseTemplateAction({ action: "openAccountSecurity", payload: change }).ok).toBe(false);
    expect(parseTemplateAction({ action: "changeAccountPassword", payload: change }).ok).toBe(
      false,
    );
  });
  it("does not mistake a network failure or arbitrary 200 for confirmed rotation", async () => {
    const respond = (status: number, body: unknown) =>
      (async () => Response.json(body, { status })) as typeof fetch;
    expect(
      await requestAccountPassword("/password", "link", change, respond(200, { ok: true })),
    ).toEqual({ status: "ok" });
    expect(
      (await requestAccountPassword("/password", "link", change, respond(200, {}))).status,
    ).toBe("uncertain");
    expect(
      (await requestAccountPassword("/password", "link", change, respond(503, {}))).status,
    ).toBe("uncertain");
    expect(
      (
        await requestAccountPassword(
          "/password",
          "link",
          change,
          respond(400, { error: "Mot de passe actuel incorrect" }),
        )
      ).status,
    ).toBe("invalid");
    expect(
      (await requestAccountPassword("/password", "link", change, respond(429, {}))).status,
    ).toBe("limited");
    expect(
      (await requestAccountPassword("/password", "link", change, respond(401, {}))).status,
    ).toBe("unauthorized");
    expect(
      (
        await requestAccountPassword("/password", "link", change, (async () => {
          throw new Error("offline");
        }) as typeof fetch)
      ).status,
    ).toBe("uncertain");
  });
});
