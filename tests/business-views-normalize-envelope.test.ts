import { describe, expect, it } from "vitest";
import { normalizeBusinessViewEnvelope } from "@/domain/business-views/normalize-envelope";

describe("Business Views — normalisation heuristique d’enveloppe", () => {
  it("ajoute dslVersion quand kind=plan et plan est présent", () => {
    const result = normalizeBusinessViewEnvelope(
      JSON.stringify({ kind: "plan", plan: { source: { modelId: "m" } }, testVariables: {} }),
    );
    expect(JSON.parse(result.json)).toMatchObject({ dslVersion: 1, kind: "plan" });
    expect(result.changes).toHaveLength(1);
  });

  it("ajoute dslVersion et kind quand plan est présent sans kind", () => {
    const result = normalizeBusinessViewEnvelope(
      JSON.stringify({ plan: { source: { modelId: "m" } }, testVariables: {} }),
    );
    expect(JSON.parse(result.json)).toMatchObject({ dslVersion: 1, kind: "plan" });
    expect(result.changes).toHaveLength(1);
  });

  it("enveloppe un plan nu strictement reconnaissable", () => {
    const result = normalizeBusinessViewEnvelope(
      JSON.stringify({ source: { modelId: "m" }, select: [] }),
    );
    expect(JSON.parse(result.json)).toEqual({
      dslVersion: 1,
      kind: "plan",
      plan: { source: { modelId: "m" }, select: [] },
      testVariables: {},
    });
    expect(result.changes[0]).toContain("plan nu");
  });

  it("ne remplace jamais une dslVersion différente", () => {
    const raw = JSON.stringify({
      dslVersion: 2,
      kind: "plan",
      plan: { source: { modelId: "m" } },
      testVariables: {},
    });
    const result = normalizeBusinessViewEnvelope(raw);
    expect(result.json).toBe(raw);
    expect(result.changes).toEqual([]);
  });

  it("ne nettoie pas une clé inconnue", () => {
    const raw = JSON.stringify({
      dslVersion: 1,
      kind: "plan",
      plan: { modelId: "m" },
      testVariables: {},
      extra: true,
    });
    const result = normalizeBusinessViewEnvelope(raw);
    expect(result.json).toBe(raw);
    expect(result.changes).toEqual([]);
  });

  it("ne normalise pas un objet manifestement mal formé", () => {
    const raw = JSON.stringify({ plan: "oops", kind: "plan" });
    const result = normalizeBusinessViewEnvelope(raw);
    expect(result.json).toBe(raw);
    expect(result.changes).toEqual([]);
  });
});
