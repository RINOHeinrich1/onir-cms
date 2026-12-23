import { describe, expect, it } from "vitest";
import { type FicheCollecteInput, validateFicheCollecte } from "@/domain/entities/fiche-collecte";

function input(overrides: Partial<FicheCollecteInput> = {}): FicheCollecteInput {
  return {
    key: "hotel",
    label: "Demande d'hôtel",
    description: "Hébergement",
    intent: "Le visiteur cherche un hôtel",
    fields: [{ name: "titre", label: "Titre", type: "text", required: true }],
    statuses: [],
    renderTemplate: "# Hôtel\n\nTitre : {{titre}}\n",
    instructions: "",
    ...overrides,
  };
}

describe("validation de la politique de propriété des fiches", () => {
  it("conserve le comportement shared par défaut", () => {
    const result = validateFicheCollecte(input());
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.ownershipPolicy).toBeUndefined();
  });

  it("accepte une politique owner sans champ personnalisé owner_id", () => {
    const result = validateFicheCollecte(input({ ownershipPolicy: "owner" }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.ownershipPolicy).toBe("owner");
  });

  it("refuse une politique inconnue", () => {
    const result = validateFicheCollecte(input({ ownershipPolicy: "team" as unknown as "shared" }));
    expect(result.ok).toBe(false);
  });

  it("réserve owner_id aux modèles individuels", () => {
    const result = validateFicheCollecte(
      input({
        ownershipPolicy: "owner",
        fields: [{ name: "owner_id", label: "Propriétaire", type: "text", required: true }],
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.some((error) => error.includes("owner_id"))).toBe(true);
  });
});
