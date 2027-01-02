import { describe, expect, it } from "vitest";
import { parseTemplateAction } from "@/domain/template-contract";

describe("privacy gérée par le template (ADR-0213)", () => {
  it("parse acceptPrivacy avec un booléen strict", () => {
    const ok = parseTemplateAction({ action: "acceptPrivacy", payload: { accepted: true } });
    expect(ok).toMatchObject({
      ok: true,
      value: { action: "acceptPrivacy", payload: { accepted: true } },
    });
    expect(parseTemplateAction({ action: "acceptPrivacy", payload: { accepted: false } }).ok).toBe(
      true,
    );
    expect(parseTemplateAction({ action: "acceptPrivacy", payload: { accepted: "true" } }).ok).toBe(
      false,
    );
    expect(parseTemplateAction({ action: "acceptPrivacy", payload: {} }).ok).toBe(false);
  });
});
