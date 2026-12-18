import { describe, expect, it } from "vitest";
import type { FieldDefaultRepository } from "@/application/ports/field-default-repository";
import { applyFicheFieldDefaults } from "@/application/use-cases/fiche/fiche-field-defaults";
import type { TemplateDefinition, TemplateField } from "@/domain/entities/chat-template";
import { validateFieldDefaultPolicy } from "@/domain/field-defaults";

const base = (fields: TemplateField[]): TemplateDefinition => ({
  key: "test",
  label: "Test",
  description: "",
  systemPrompt: "",
  fields,
  renderTemplate: "",
});

describe("field defaults — politiques", () => {
  it("valide les politiques compatibles", () => {
    expect(
      validateFieldDefaultPolicy({
        name: "statut",
        label: "Statut",
        type: "select",
        required: false,
        options: ["brouillon", "publie"],
        defaultPolicy: { kind: "literal", value: "brouillon" },
      }),
    ).toEqual([]);
    expect(
      validateFieldDefaultPolicy({
        name: "ref",
        label: "Réf",
        type: "text",
        required: false,
        defaultPolicy: { kind: "uuid" },
      }),
    ).toEqual([]);
    expect(
      validateFieldDefaultPolicy({
        name: "num",
        label: "Num",
        type: "number",
        required: false,
        defaultPolicy: { kind: "autoIncrement" },
      }),
    ).toEqual([]);
    expect(
      validateFieldDefaultPolicy({
        name: "created",
        label: "Créé",
        type: "text",
        required: false,
        defaultPolicy: { kind: "now" },
      }),
    ).toEqual([]);
  });

  it("refuse les politiques incompatibles et les options invalides", () => {
    expect(
      validateFieldDefaultPolicy({
        name: "statut",
        label: "Statut",
        type: "select",
        required: false,
        options: ["a"],
        defaultPolicy: { kind: "literal", value: "b" },
      }),
    ).toHaveLength(1);
    expect(
      validateFieldDefaultPolicy({
        name: "ref",
        label: "Réf",
        type: "number",
        required: false,
        defaultPolicy: { kind: "uuid" },
      }),
    ).toHaveLength(1);
    expect(
      validateFieldDefaultPolicy({
        name: "num",
        label: "Num",
        type: "text",
        required: false,
        defaultPolicy: { kind: "autoIncrement" },
      }),
    ).toHaveLength(1);
    expect(
      validateFieldDefaultPolicy({
        name: "x",
        label: "X",
        type: "text",
        required: false,
        defaultPolicy: { kind: "now" },
        autoUpdate: true,
      }),
    ).toHaveLength(1);
  });
});

describe("field defaults — application", () => {
  it("applique les défauts à la création sans écraser une valeur fournie", async () => {
    const definition = base([
      {
        name: "statut",
        label: "Statut",
        type: "select",
        required: false,
        options: ["brouillon", "publie"],
        defaultPolicy: { kind: "literal", value: "brouillon" },
        applyOn: "create",
      },
      {
        name: "ref",
        label: "Réf",
        type: "text",
        required: false,
        defaultPolicy: { kind: "uuid" },
        applyOn: "create",
      },
      {
        name: "created",
        label: "Créé",
        type: "text",
        required: false,
        defaultPolicy: { kind: "now" },
        applyOn: "create",
      },
      {
        name: "num",
        label: "Num",
        type: "number",
        required: false,
        defaultPolicy: { kind: "autoIncrement" },
        applyOn: "create",
      },
    ]);
    const repo: FieldDefaultRepository = {
      nextAutoIncrement: async () => 7,
      recordAudit: async () => undefined,
    };
    const result = await applyFicheFieldDefaults({
      definition,
      data: { statut: "publie" },
      mode: "create",
      organizationId: "org",
      ficheCollecteId: "model",
      repository: repo,
      now: new Date("2026-12-18T10:00:00.000Z"),
    });
    expect(result.data.statut).toBe("publie");
    expect(result.data.ref).toMatch(/^[0-9a-f-]{36}$/);
    expect(result.data.created).toBe("2026-12-18T10:00:00.000Z");
    expect(result.data.num).toBe(7);
    expect(result.applied.map((entry) => entry.field)).toEqual(["ref", "created", "num"]);
  });

  it("met à jour uniquement les champs autoUpdate en mode update", async () => {
    const definition = base([
      {
        name: "created",
        label: "Créé",
        type: "text",
        required: false,
        defaultPolicy: { kind: "now" },
        applyOn: "create",
      },
      {
        name: "updated",
        label: "Modifié",
        type: "text",
        required: false,
        defaultPolicy: { kind: "now" },
        applyOn: "create_and_update",
        autoUpdate: true,
      },
      {
        name: "ref",
        label: "Réf",
        type: "text",
        required: false,
        defaultPolicy: { kind: "uuid" },
        applyOn: "create",
      },
    ]);
    const result = await applyFicheFieldDefaults({
      definition,
      data: { created: "old-create", updated: "old-update", ref: "old-ref" },
      mode: "update",
      organizationId: "org",
      ficheCollecteId: "model",
      now: new Date("2026-12-18T11:00:00.000Z"),
    });
    expect(result.data.created).toBe("old-create");
    expect(result.data.ref).toBe("old-ref");
    expect(result.data.updated).toBe("2026-12-18T11:00:00.000Z");
    expect(result.applied.map((entry) => entry.field)).toEqual(["updated"]);
  });
});
