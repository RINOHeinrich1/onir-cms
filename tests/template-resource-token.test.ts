import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  signedTemplateResourceUrl,
  verifyTemplateResourceAccess,
} from "@/lib/template-resource-token";

const ACCESS = {
  organizationId: "00000000-0000-4000-8000-000000000001",
  linkId: "00000000-0000-4000-8000-000000000002",
  templateVersionId: "00000000-0000-4000-8000-000000000003",
  contractKey: "library",
  surface: "page" as const,
  modelId: "00000000-0000-4000-8000-000000000004",
  ficheId: "00000000-0000-4000-8000-000000000005",
  locator: "pages[0].image",
  digest: "a".repeat(64),
  bindingId: "00000000-0000-4000-8000-000000000006",
  bindingRevision: 3,
};

beforeAll(() => {
  vi.stubEnv("SESSION_SECRET", "template-resource-test-secret");
});

describe("template resource token", () => {
  it("signe et vérifie une capacité", () => {
    const url = signedTemplateResourceUrl(ACCESS);
    const token = new URL(url, "https://onir.test").searchParams.get("t") ?? "";
    expect(verifyTemplateResourceAccess(ACCESS, token)).toBe(true);
  });

  it("refuse un binding différent à révision identique", () => {
    const token =
      new URL(signedTemplateResourceUrl(ACCESS), "https://onir.test").searchParams.get("t") ?? "";
    expect(verifyTemplateResourceAccess({ ...ACCESS, bindingId: ACCESS.modelId }, token)).toBe(
      false,
    );
  });

  it("refuse une altération du locator", () => {
    const url = signedTemplateResourceUrl(ACCESS);
    const token = new URL(url, "https://onir.test").searchParams.get("t") ?? "";
    expect(verifyTemplateResourceAccess({ ...ACCESS, locator: "pages[1].image" }, token)).toBe(
      false,
    );
  });
});
