import { describe, expect, it } from "vitest";
import {
  attachmentAllowsSurface,
  type BusinessViewAttachment,
  resolveTemplateBinding,
  validateAttachmentConfiguration,
  validateAttachmentContract,
  validateAttachmentParameterBindings,
  validateAttachmentRuntimeDefaults,
  validateAttachmentShape,
} from "@/domain/business-views/runtime-attachment";

const attachment: BusinessViewAttachment = {
  id: "att-a",
  organizationId: "org-a",
  businessViewId: "view-a",
  chatLinkId: "link-a",
  enabled: true,
  surfaces: ["page", "widget"],
  parameterBindings: [],
  runtimeDefaults: {},
  exposedColumns: ["nom", "prix"],
  cacheTtlSeconds: 60,
  validatedContractVersion: 2,
  validatedContractHash: "h2",
  validatedSemanticHash: "s2",
  createdBy: null,
  createdAt: "",
  updatedAt: "",
};
const current = { version: 2, contractHash: "h2", semanticHash: "s2" };

describe("runtime attachment", () => {
  it("valide la forme d’un attachement", () => {
    expect(
      validateAttachmentShape({
        enabled: true,
        surfaces: ["page"],
        runtimeDefaults: {},
        exposedColumns: ["nom"],
      }),
    ).toEqual([]);
    expect(
      validateAttachmentShape({
        enabled: true,
        surfaces: [],
        runtimeDefaults: {},
        exposedColumns: [],
      }),
    ).toHaveLength(2);
    expect(
      validateAttachmentShape({
        enabled: true,
        surfaces: ["page"],
        runtimeDefaults: {},
        exposedColumns: ["nom", "nom"],
      }),
    ).toContain("Les colonnes exposées contiennent un doublon.");
  });
  it("refuse les sources non privilégiées pour les paramètres réservés", () => {
    const definitions = [
      { name: "appUserId", type: "string" as const, allowedSources: ["actor", "runtime"] as const },
    ];
    expect(
      validateAttachmentParameterBindings(definitions, [
        { parameter: "appUserId", source: "runtime" },
      ]),
    ).toEqual(["Source non autorisée pour appUserId : runtime"]);
    expect(
      validateAttachmentParameterBindings(definitions, [
        { parameter: "appUserId", source: "actor" },
      ]),
    ).toEqual([]);
    expect(validateAttachmentRuntimeDefaults(definitions, { appUserId: "bob" })).toEqual([
      "Valeur par défaut interdite pour appUserId.",
    ]);
  });

  it("valide les runtimeDefaults avec la définition complète du paramètre", () => {
    const definitions = [
      { name: "seuil", type: "integer" as const, min: 1, max: 10 },
      { name: "statut", type: "enum" as const, options: [{ value: "ok", label: "OK" }] },
      {
        name: "tags",
        type: "multi" as const,
        maxItems: 2,
        options: [
          { value: "a", label: "A" },
          { value: "b", label: "B" },
          { value: "c", label: "C" },
        ],
      },
      { name: "code", type: "string" as const, pattern: "^[A-Z]{3}$" },
      { name: "note", type: "string" as const, nullable: true },
    ];
    expect(validateAttachmentRuntimeDefaults(definitions, { seuil: 11 })).toContain(
      "Valeur par défaut invalide pour seuil.",
    );
    expect(validateAttachmentRuntimeDefaults(definitions, { seuil: 5 })).toEqual([]);
    expect(validateAttachmentRuntimeDefaults(definitions, { statut: "ok" })).toEqual([]);
    expect(validateAttachmentRuntimeDefaults(definitions, { statut: "inconnu" })).toContain(
      "Valeur par défaut invalide pour statut.",
    );
    expect(validateAttachmentRuntimeDefaults(definitions, { note: null })).toEqual([]);
    expect(
      validateAttachmentRuntimeDefaults([{ name: "x", type: "string" }], { x: null }),
    ).toContain("Valeur par défaut invalide pour x.");
    expect(validateAttachmentRuntimeDefaults(definitions, { tags: ["a", "b"] })).toEqual([]);
    expect(validateAttachmentRuntimeDefaults(definitions, { tags: ["a", "b", "c"] })).toContain(
      "Valeur par défaut invalide pour tags.",
    );
    expect(validateAttachmentRuntimeDefaults(definitions, { tags: ["a", "a"] })).toContain(
      "Valeur par défaut invalide pour tags.",
    );
    expect(validateAttachmentRuntimeDefaults(definitions, { tags: ["z"] })).toContain(
      "Valeur par défaut invalide pour tags.",
    );
    expect(validateAttachmentRuntimeDefaults(definitions, { code: "ABC" })).toEqual([]);
    expect(validateAttachmentRuntimeDefaults(definitions, { code: "abc" })).toContain(
      "Valeur par défaut invalide pour code.",
    );
    expect(
      validateAttachmentRuntimeDefaults(
        [{ name: "appUserId", type: "string", allowedSources: ["runtime"] }],
        { appUserId: "x" },
      ),
    ).toEqual(["Valeur par défaut interdite pour appUserId."]);
  });

  it("valide la configuration complète (colonnes contrat et cache)", () => {
    const errors = validateAttachmentConfiguration({
      definitions: [],
      viewColumns: ["nom"],
      surfaces: ["page"],
      runtimeDefaults: {},
      exposedColumns: ["inconnue"],
      parameterBindings: [],
      cacheTtlSeconds: 3601,
    });
    expect(errors).toContain("Colonne exposée absente du contrat courant : inconnue");
    expect(errors).toContain("Durée du cache invalide (entier entre 0 et 3600 secondes).");
  });

  it("classe compatible / needs_validation / incompatible", () => {
    expect(validateAttachmentContract(attachment, current).status).toBe("compatible");
    expect(validateAttachmentContract(attachment, { ...current, version: 3 }).status).toBe(
      "needs_validation",
    );
    expect(validateAttachmentContract(attachment, { ...current, version: 1 }).status).toBe(
      "incompatible",
    );
    expect(validateAttachmentContract({ ...attachment, enabled: false }, current).status).toBe(
      "incompatible",
    );
    expect(
      validateAttachmentContract({ ...attachment, validatedContractHash: "old" }, current).status,
    ).toBe("needs_validation");
  });
  it("vérifie les surfaces autorisées", () => {
    expect(attachmentAllowsSurface(attachment, "page")).toBe(true);
    expect(attachmentAllowsSurface(attachment, "chat")).toBe(false);
    expect(attachmentAllowsSurface({ ...attachment, enabled: false }, "page")).toBe(false);
  });
  it("résout le binding template avec priorité au lien", () => {
    const template = { id: "b1", linkId: null };
    const link = { id: "b2", linkId: "link-a" };
    expect(resolveTemplateBinding([template, link], "link-a")).toEqual({
      kind: "resolved",
      binding: link,
      origin: "link",
    });
    expect(resolveTemplateBinding([template, link], "link-b")).toEqual({
      kind: "resolved",
      binding: template,
      origin: "template",
    });
    expect(resolveTemplateBinding([link], "link-b")).toEqual({ kind: "none" });
  });
});
