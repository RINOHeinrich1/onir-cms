import { describe, expect, it } from "vitest";
import {
  assertExactImportSlots,
  parseCommitImportInput,
} from "@/application/use-cases/chatbot-bundle/parse-import-input";
import {
  importRequestMac,
  sameImportRequestMac,
} from "@/infrastructure/chatbot-bundle/import-request-mac";

const scope = { organizationId: "org-a", actorId: "actor-a" };
const envelope = {
  bundle: "{}",
  planHash: "a".repeat(64),
  confirmation: { expiresAt: "2026-12-10T10:00:00.000Z", proof: "b".repeat(64) },
  idempotencyKey: "a82c92e1-548c-4ff9-81b7-e79d25d74920",
  secretValues: [
    { ref: "a", value: "fictional-a" },
    { ref: "b", value: "fictional-b" },
  ],
};
const mac = (raw: unknown, key = "test-key", actor = scope) =>
  importRequestMac(key, actor, parseCommitImportInput(raw));

describe("B04.C commit envelope and MAC", () => {
  it("rejects unapproved envelope fields and malformed proof/key", () => {
    for (const extra of [
      { organizationId: "other" },
      { assets: [] },
      { plan: {} },
      { secrets: {} },
    ])
      expect(() => parseCommitImportInput({ ...envelope, ...extra })).toThrow();
    expect(() => parseCommitImportInput({ ...envelope, idempotencyKey: "bad" })).toThrow();
    expect(() => parseCommitImportInput({ ...envelope, confirmation: { proof: "bad" } })).toThrow();
  });
  it("rejects duplicate, empty, malformed and oversized slots", () => {
    for (const secretValues of [
      [envelope.secretValues[0], envelope.secretValues[0]],
      [{ ref: "a", value: " " }],
      [{ ref: "../a", value: "x" }],
      [{ ref: "a", value: "é".repeat(50_001) }],
      Array.from({ length: 22 }, (_, i) => ({ ref: `a${i}`, value: "x".repeat(100_000) })),
    ])
      expect(() => parseCommitImportInput({ ...envelope, secretValues })).toThrow();
  });
  it("requires exact server-side refs", () => {
    const values = parseCommitImportInput(envelope).secretValues;
    expect(() => assertExactImportSlots([{ ref: "a" }, { ref: "b" }], values)).not.toThrow();
    expect(() => assertExactImportSlots([{ ref: "a" }], values)).toThrow();
    expect(() => assertExactImportSlots([{ ref: "a" }, { ref: "c" }], values)).toThrow();
  });
  it("is stable for reordered options and slots and changed receipt", () => {
    const first = { ...envelope, bindingOptions: { a: true, b: false } };
    const second = {
      ...envelope,
      bindingOptions: { b: false, a: true },
      secretValues: [...envelope.secretValues].reverse(),
      confirmation: { ...envelope.confirmation, proof: "c".repeat(64) },
    };
    expect(sameImportRequestMac(mac(first), mac(second))).toBe(true);
  });
  it("separates archive MACs from JSON and binds the exact archive bytes", () => {
    const input = parseCommitImportInput(envelope);
    const first = importRequestMac("test-key", scope, input, "d".repeat(64));
    expect(first).not.toBe(mac(envelope));
    expect(first).not.toBe(importRequestMac("test-key", scope, input, "e".repeat(64)));
    expect(first).toBe(importRequestMac("test-key", scope, input, "d".repeat(64)));
    expect(() => importRequestMac("test-key", scope, input, "bad")).toThrow();
  });
  it("detects content, scope, plan, options, slot and key changes", () => {
    const original = mac(envelope);
    for (const changed of [
      { bundle: "{ }" },
      { planHash: "c".repeat(64) },
      { dataOptions: { includeRecords: true } },
      { secretValues: [{ ref: "a", value: "other" }, envelope.secretValues[1]] },
      { idempotencyKey: "a82c92e1-548c-4ff9-81b7-e79d25d74921" },
    ])
      expect(sameImportRequestMac(original, mac({ ...envelope, ...changed }))).toBe(false);
    expect(sameImportRequestMac(original, mac(envelope, "rotated-key"))).toBe(false);
    expect(
      sameImportRequestMac(original, mac(envelope, "test-key", { ...scope, actorId: "b" })),
    ).toBe(false);
    expect(
      sameImportRequestMac(original, mac(envelope, "test-key", { ...scope, organizationId: "b" })),
    ).toBe(false);
    expect(sameImportRequestMac(original, "bad")).toBe(false);
  });
});
