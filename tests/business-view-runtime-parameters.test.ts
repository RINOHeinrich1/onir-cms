import { describe, expect, it } from "vitest";
import type { BusinessViewParameterDefinition } from "@/domain/business-views/parameter-contract";
import {
  type RuntimeParameterResolutionInput,
  resolveRuntimeParameters,
} from "@/domain/business-views/runtime-parameters";

const def = (
  overrides: Partial<BusinessViewParameterDefinition>,
): BusinessViewParameterDefinition => ({
  name: "n",
  type: "integer",
  allowedSources: ["runtime"],
  required: false,
  nullable: false,
  ...overrides,
});

function run(
  input: Partial<RuntimeParameterResolutionInput> & {
    definitions: BusinessViewParameterDefinition[];
  },
) {
  return resolveRuntimeParameters({ sources: {}, ...input });
}

describe("runtime parameter resolution", () => {
  it("applique la priorité system > actor > runtime > template > assistant", () => {
    const result = run({
      definitions: [
        def({
          name: "x",
          type: "string",
          allowedSources: ["system", "actor", "runtime", "template", "assistant"],
        }),
      ],
      sources: {
        system: { x: "system" },
        actor: { x: "actor" },
        runtime: { x: "runtime" },
        template: { x: "template" },
        assistant: { x: "assistant" },
      },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.values.x).toBe("system");
      expect(result.value.origins.x).toBe("system");
    }
  });

  it("rejette explicitement une source non autorisée, même si une autre source est fournie", () => {
    const result = run({
      definitions: [def({ name: "organizationId", type: "string", allowedSources: ["system"] })],
      sources: { system: { organizationId: "ORG_A" }, runtime: { organizationId: "ORG_B" } },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.some((e) => e.code === "SOURCE_NOT_ALLOWED")).toBe(true);
  });

  it("rejette les paramètres inconnus et les sources inconnues", () => {
    const result = run({
      definitions: [def({})],
      sources: { runtime: { n: 1, inconnu: 2 }, template: { n: 2 } } as never,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.code === "UNKNOWN_PARAMETER")).toBe(true);
      expect(result.errors.some((e) => e.code === "SOURCE_NOT_ALLOWED")).toBe(true);
    }
  });

  it("un null explicite accepté ne déclenche jamais de runtimeDefault", () => {
    const result = run({
      definitions: [def({ name: "seuil", type: "number", nullable: true, required: true })],
      runtimeDefaultsView: { seuil: 10 },
      sources: { runtime: { seuil: null } },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.values.seuil).toBeNull();
      expect(result.value.origins.seuil).toBe("null");
    }
  });

  it("refuse un null explicite si nullable=false", () => {
    const result = run({
      definitions: [def({ name: "seuil", type: "number", nullable: false })],
      sources: { runtime: { seuil: null } },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]?.code).toBe("INVALID_PARAMETER_VALUE");
  });

  it("applique les défauts attachement puis vue, dans cet ordre", () => {
    const result = run({
      definitions: [def({ name: "n", required: false, nullable: false })],
      runtimeDefaultsView: { n: 10 },
      runtimeDefaultsAttachment: { n: 25 },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.values.n).toBe(25);
      expect(result.value.origins.n).toBe("runtimeDefaultAttachment");
    }
  });

  it("interdit un runtimeDefault sur system/actor et un défaut inconnu", () => {
    const forbidden = run({
      definitions: [def({ name: "organizationId", type: "string", allowedSources: ["system"] })],
      runtimeDefaultsView: { organizationId: "ORG_A" },
    });
    expect(forbidden.ok).toBe(false);
    if (!forbidden.ok)
      expect(forbidden.errors.some((e) => e.code === "RUNTIME_DEFAULT_FORBIDDEN_SOURCE")).toBe(
        true,
      );
    const unknown = run({ definitions: [def({})], runtimeDefaultsView: { inconnu: 1 } });
    expect(unknown.ok).toBe(false);
    if (!unknown.ok)
      expect(unknown.errors.some((e) => e.code === "RUNTIME_DEFAULT_UNKNOWN_PARAMETER")).toBe(true);
  });

  it("applique required/nullable après les défauts", () => {
    const missing = run({
      definitions: [def({ required: true, nullable: true })],
      runtimeDefaultsView: {},
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.errors[0]?.code).toBe("MISSING_PARAMETER");
    const optionalNull = run({ definitions: [def({ required: false, nullable: true })] });
    expect(optionalNull.ok).toBe(true);
    if (optionalNull.ok) expect(optionalNull.value.values.n).toBeNull();
    const requiredDefault = run({
      definitions: [def({ required: true })],
      runtimeDefaultsView: { n: 5 },
    });
    expect(requiredDefault.ok).toBe(true);
  });

  it("refuse une identité réservée fournie par runtime même si le contrat ancien l'autorisait", () => {
    const definition = def({
      name: "appUserId",
      type: "string",
      allowedSources: ["actor", "runtime"],
      required: true,
    });
    const runtimeOnly = run({
      definitions: [definition],
      sources: { runtime: { appUserId: "bob" } },
    });
    expect(runtimeOnly.ok).toBe(false);
    if (!runtimeOnly.ok) {
      expect(runtimeOnly.errors.some((e) => e.code === "SOURCE_NOT_ALLOWED")).toBe(true);
    }
    const runtimeDefault = run({
      definitions: [definition],
      runtimeDefaultsView: { appUserId: "bob" },
    });
    expect(runtimeDefault.ok).toBe(false);
    if (!runtimeDefault.ok) {
      expect(runtimeDefault.errors.some((e) => e.code === "RUNTIME_DEFAULT_FORBIDDEN_SOURCE")).toBe(
        true,
      );
    }
    const actor = run({ definitions: [definition], sources: { actor: { appUserId: "alice" } } });
    expect(actor.ok).toBe(true);
    if (actor.ok) expect(actor.value.values.appUserId).toBe("alice");
  });

  it("réserve les paramètres système et identité lors de la validation du contrat", () => {
    // La validation complète du plan est couverte par business-view-parameter-validation.test.ts
  });

  it("valide multi et masque les paramètres sensibles", () => {
    const result = run({
      definitions: [
        def({
          name: "statuts",
          type: "multi",
          options: [
            { value: "paid", label: "Payé" },
            { value: "pending", label: "En attente" },
          ],
        }),
        def({ name: "secret", type: "string", sensitive: true, required: false, nullable: true }),
      ],
      sources: { runtime: { statuts: ["paid", "pending"], secret: "valeur" } },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.values.secret).toBe("valeur");
      expect(result.value.maskedValues.secret).toBe("[REDACTED]");
    }
    const invalid = run({
      definitions: [
        def({ name: "statuts", type: "multi", options: [{ value: "paid", label: "Payé" }] }),
      ],
      sources: { runtime: { statuts: [] } },
    });
    expect(invalid.ok).toBe(false);
  });
});
