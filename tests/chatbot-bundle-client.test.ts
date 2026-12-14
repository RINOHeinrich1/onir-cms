import { describe, expect, it } from "vitest";
import {
  type BundlePreview,
  canConfirm,
  commitRequest,
  newPreviewInput,
  withRef,
} from "@/components/links/bundle-client";

const now = Date.parse("2026-12-10T12:00:00Z");
const preview: BundlePreview = {
  ok: true,
  status: "secrets_required",
  readyToImport: false,
  planHash: "a".repeat(64),
  confirmation: { expiresAt: "2026-12-10T12:10:00Z", proof: "b".repeat(64) },
  decisions: [],
  secretSlots: [{ ref: "token", uses: [] }],
  aiCandidates: [],
  selections: [],
  counts: { recordsToCreate: 0, recordsToReuse: 0, plannedAssetBytes: 0 },
};
describe("B05 — client bundle", () => {
  it("opts in to no records and keeps the preview free of secret values", () => {
    const input = newPreviewInput("{}");
    const request = commitRequest(
      input,
      preview,
      new Map([
        ["token", "synthetic"],
        ["unrelated", "ignored"],
      ]),
      "key",
      now,
    );
    expect(input.dataOptions).toEqual({ includeRecords: false });
    expect(input).not.toHaveProperty("secretValues");
    expect(request.secretValues).toEqual([{ ref: "token", value: "synthetic" }]);
    expect(request.bundle).toBe(input.bundle);
  });
  it("rejects missing/oversized slots and expired proof", () => {
    const input = newPreviewInput("{}");
    expect(() => commitRequest(input, preview, new Map(), "key", now)).toThrow();
    expect(() =>
      commitRequest(input, preview, new Map([["token", "x".repeat(100001)]]), "key", now),
    ).toThrow();
    expect(canConfirm(preview, now + 600000)).toBe(false);
    expect(canConfirm({ ...preview, status: "blocked" }, now)).toBe(false);
  });
  it("keeps omissions explicit and disjoint from review", () => {
    const previous = { reviewWebhookRefs: ["hook"] };
    expect(withRef(previous, "omitWebhookRefs", "hook", "reviewWebhookRefs")).toEqual({
      omitWebhookRefs: ["hook"],
      reviewWebhookRefs: [],
    });
    expect(previous.reviewWebhookRefs).toEqual(["hook"]);
  });
});
