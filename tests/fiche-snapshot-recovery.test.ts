import { describe, expect, it, vi } from "vitest";
import type { Actor } from "@/application/actor";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { FicheRepository, UpdateFicheInput } from "@/application/ports/fiche-repository";
import { updateFiche } from "@/application/use-cases/fiche/manage-fiches";
import { type Fiche, MANUAL_FICHE_DEFINITION } from "@/domain/entities/fiche";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";

const actor: Actor = { id: "admin", organizationId: "org-a", role: "admin", isSuperAdmin: false };
const model: FicheCollecte = {
  id: "orders",
  organizationId: "org-a",
  key: "commandes",
  label: "Commandes",
  description: "",
  intent: "",
  fields: [
    { name: "article", label: "Article", type: "text", required: true },
    { name: "montant", label: "Montant", type: "number", required: true },
  ],
  statuses: [],
  renderTemplate: "{{article}}",
  instructions: "",
  ownershipPolicy: "owner",
  version: 1,
  createdBy: null,
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
};
const original = { article: "chaussures", montant: 100 };
function setup(fichePatch: Partial<Fiche> = {}, modelResult: FicheCollecte | null = model) {
  const fiche: Fiche = {
    id: "fiche-a",
    organizationId: "org-a",
    conversationId: null,
    appUserId: "alice",
    createdBy: null,
    ficheCollecteId: model.id,
    ficheKey: model.key,
    definition: null,
    data: original,
    scopeMode: "global",
    archivee: false,
    createdAt: model.createdAt,
    ...fichePatch,
  };
  const update = vi.fn(async (_org: string, _id: string, patch: UpdateFicheInput) => ({
    ...fiche,
    ...(patch.recoverDefinition ? { definition: patch.recoverDefinition.definition } : {}),
    ...(patch.data ? { data: patch.data } : {}),
  }));
  const findById = vi.fn(async () => modelResult);
  const deps = {
    fiches: { findById: async () => fiche, update } as unknown as FicheRepository,
    ficheCollectes: { findById } as unknown as FicheCollecteRepository,
  };
  const save = (data: Record<string, unknown> = { article: "sac", montant: 120 }) =>
    updateFiche(deps, actor, fiche.id, { data, recoverDefinition: MANUAL_FICHE_DEFINITION });
  return { save, update, findById };
}
describe("Modification de fiches : snapshot manquant", () => {
  it("reconstruit uniquement le modèle réel et demande sa persistance atomique", async () => {
    const { save, update, findById } = setup();
    const result = await save();
    expect(findById).toHaveBeenCalledWith("org-a", "orders");
    expect(update).toHaveBeenCalledWith(
      "org-a",
      "fiche-a",
      expect.objectContaining({
        recoverDefinition: {
          expectedModelId: "orders",
          expectedData: original,
          definition: expect.objectContaining({
            key: "commandes",
            sourceFicheId: "orders",
            sourceVersion: 1,
          }),
        },
        data: expect.objectContaining({ article: "sac", montant: 120 }),
      }),
    );
    expect(result.appUserId).toBe("alice");
    expect(result.definition?.fields.map((field) => field.name)).not.toContain("plateformes");
  });
  it("conserve un snapshot historique valide même si le modèle actuel a évolué", async () => {
    const historical = {
      key: model.key,
      label: model.label,
      description: "",
      systemPrompt: "",
      renderTemplate: model.renderTemplate,
      fields: model.fields,
      sourceFicheId: model.id,
      sourceVersion: 1,
    };
    const { save, update, findById } = setup({ definition: historical }, { ...model, version: 2 });
    expect((await save()).definition).toEqual(historical);
    expect(findById).not.toHaveBeenCalled();
    expect(update.mock.calls[0]?.[2].recoverDefinition).toBeUndefined();
  });
  it("ne persiste rien lorsque la nouvelle commande est invalide", async () => {
    const { save, update } = setup();
    await expect(save({ article: "", montant: 120 })).rejects.toThrow("Article");
    expect(update).not.toHaveBeenCalled();
  });
  it("refuse un modèle absent ou hors organisation sans revenir à la prospection", async () => {
    for (const candidate of [null, { ...model, organizationId: "org-b" }]) {
      const { save, update } = setup({}, candidate);
      await expect(save()).rejects.toMatchObject({ status: 409 });
      expect(update).not.toHaveBeenCalled();
    }
  });
  it("ne devine pas une version historique ou ne supprime pas un champ existant", async () => {
    const evolved = setup({}, { ...model, version: 2 });
    await expect(evolved.save()).rejects.toMatchObject({ status: 409 });
    expect(evolved.update).not.toHaveBeenCalled();
    const unknownField = setup({ data: { ...original, historique: "à conserver" } });
    await expect(unknownField.save()).rejects.toMatchObject({ status: 409 });
    expect(unknownField.update).not.toHaveBeenCalled();
  });
  it("signale un snapshot de prospection incohérent sur un modèle de commandes", async () => {
    const { save, update } = setup({ definition: MANUAL_FICHE_DEFINITION });
    await expect(save()).rejects.toMatchObject({ status: 409 });
    expect(update).not.toHaveBeenCalled();
  });
  it("conserve le mode legacy réservé aux véritables fiches manuelles indépendantes", async () => {
    const { save, update, findById } = setup({ ficheCollecteId: null, ficheKey: null });
    await save({
      plateformes: ["site web"],
      description: "Site",
      budget: "100",
      duree: "1 mois",
      contact: "client@example.test",
    });
    expect(findById).not.toHaveBeenCalled();
    expect(update.mock.calls[0]?.[2].recoverDefinition).toBeUndefined();
  });
  it("refuse le fallback legacy pour une fiche orpheline ayant une clé de modèle", async () => {
    const { save, update } = setup({ ficheCollecteId: null });
    await expect(save()).rejects.toMatchObject({ status: 409 });
    expect(update).not.toHaveBeenCalled();
  });
});
