import { describe, expect, it } from "vitest";
import { parseTemplateAction } from "@/domain/template-contract";

describe("ADR-0197 — messages du profil", () => {
  it("correlates a valid load or update request", () => {
    expect(
      parseTemplateAction({ action: "loadAccountProfile", payload: { requestId: "profile-1" } }),
    ).toEqual({
      ok: true,
      value: { action: "loadAccountProfile", payload: { requestId: "profile-1" } },
    });
    const patch = { revision: "a".repeat(64), profileData: { q: 0, n: null, empty: "" } };
    expect(
      parseTemplateAction({
        action: "updateAccountProfile",
        payload: { requestId: "profile-2", patch },
      }),
    ).toEqual({
      ok: true,
      value: { action: "updateAccountProfile", payload: { requestId: "profile-2", patch } },
    });
  });
  it("refuses invalid request IDs or actor-specified mutation", () => {
    expect(
      parseTemplateAction({ action: "loadAccountProfile", payload: { requestId: "" } }).ok,
    ).toBe(false);
    expect(
      parseTemplateAction({
        action: "updateAccountProfile",
        payload: { requestId: "x", patch: { revision: "a".repeat(64), appUserId: "bob" } },
      }).ok,
    ).toBe(false);
  });
});
