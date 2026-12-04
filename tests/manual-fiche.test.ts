import { describe, expect, it, vi } from "vitest";
import type { Actor } from "@/application/actor";
import type { AttachmentRepository } from "@/application/ports/attachment-repository";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { FicheRepository } from "@/application/ports/fiche-repository";
import type { ProspectRepository } from "@/application/ports/prospect-repository";
import { createFiche } from "@/application/use-cases/fiche/manage-fiches";
import { renderFicheDocument } from "@/application/use-cases/fiche/render-fiche";
import { type Fiche, MANUAL_FICHE_DEFINITION, MANUAL_FICHE_KEY } from "@/domain/entities/fiche";

const ACTOR: Actor = {
  id: "user-1",
  role: "admin",
  organizationId: "org-1",
  isSuperAdmin: false,
};

const DATA = {
  plateformes: ["site web"],
  description: "Refonte du site",
  budget: "10 000 €",
  duree: "3 mois",
  contact: "client@example.com",
  contraintesTechno: "",
  lienDocSpec: "",
};

function fiche(overrides: Partial<Fiche> = {}): Fiche {
  return {
    id: "fiche-1",
    organizationId: "org-1",
    conversationId: null,
    prospectId: null,
    createdBy: "user-1",
    definition: MANUAL_FICHE_DEFINITION,
    data: DATA,
    archivee: false,
    chatLinkIds: [],
    createdAt: new Date(0).toISOString(),
    ...overrides,
  };
}

async function create(overrides: Record<string, unknown> = {}) {
  const create = vi.fn(async (_organizationId: string, _input: unknown) => fiche());
  const deps = {
    fiches: { create } as unknown as FicheRepository,
  };
  const result = await createFiche(deps, ACTOR, {
    data: DATA,
    chatLinkIds: ["link-1"],
    ...overrides,
  });
  return { result, create };
}

describe("fiche manuelle sans modèle de raisonnement", () => {
  it("crée une fiche avec la définition intégrée et 0..N chatbots", async () => {
    const { create: createMock } = await create();
    expect(createMock).toHaveBeenCalledWith(
      "org-1",
      expect.objectContaining({
        definition: MANUAL_FICHE_DEFINITION,
        ficheKey: MANUAL_FICHE_KEY,
        chatLinkIds: ["link-1"],
        data: expect.objectContaining({ description: "Refonte du site" }),
      }),
    );
  });

  it("refuse une fiche manuelle incomplète", async () => {
    const create = vi.fn(async () => fiche());
    await expect(
      createFiche({ fiches: { create } as unknown as FicheRepository }, ACTOR, {
        data: { ...DATA, description: "" },
      }),
    ).rejects.toThrow(/Description du projet/);
  });

  it("utilise le snapshot d'une fiche de collecte choisie", async () => {
    const create = vi.fn(async (_organizationId: string, _input: unknown) => fiche());
    const ficheCollecte = {
      id: "fc-1",
      organizationId: "org-1",
      key: "hotel",
      label: "Hôtel",
      description: "Fiche hôtel",
      intent: "",
      fields: [{ name: "nom", label: "Nom", type: "text" as const, required: true }],
      statuses: [],
      renderTemplate: "# {{nom}}",
      instructions: "",
      version: 1,
      createdBy: null,
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
    };
    const deps = {
      fiches: { create } as unknown as FicheRepository,
      ficheCollectes: {
        findById: async () => ficheCollecte,
      } as unknown as FicheCollecteRepository,
    };
    await createFiche(deps, ACTOR, {
      ficheCollecteId: "fc-1",
      data: { nom: "Hôtel Anosibe" },
    });
    expect(create).toHaveBeenCalledWith(
      "org-1",
      expect.objectContaining({
        ficheKey: "hotel",
        ficheCollecteId: "fc-1",
        definition: expect.objectContaining({
          key: "hotel",
          label: "Hôtel",
          fields: ficheCollecte.fields,
        }),
        data: { nom: "Hôtel Anosibe" },
      }),
    );
  });

  it("rend une fiche depuis son snapshot", async () => {
    const rendered = await renderFicheDocument(
      {
        fiches: {} as FicheRepository,
        prospects: { findById: async () => null } as unknown as ProspectRepository,
        attachments: { listByFiche: async () => [] } as unknown as AttachmentRepository,
      },
      "org-1",
      fiche({ chatLinkIds: ["link-1"] }),
    );
    expect(rendered.markdown).toContain("Refonte du site");
    expect(rendered.markdown).toContain("10 000 €");
  });
});

describe("permission par défaut du modèle", () => {
  it("applique la portée et les chatbots par défaut aux nouvelles fiches", async () => {
    const create = vi.fn(async (_organizationId: string, _input: unknown) => fiche());
    const ficheCollecte = {
      id: "fc-1",
      organizationId: "org-1",
      key: "hotel",
      label: "Hôtel",
      description: "",
      intent: "",
      fields: [{ name: "nom", label: "Nom", type: "text" as const, required: true }],
      statuses: [],
      renderTemplate: "# {{nom}}",
      instructions: "",
      version: 1,
      createdBy: null,
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
      defaultScopeMode: "restricted" as const,
      defaultChatLinkIds: ["link-1"],
    };
    await createFiche(
      {
        fiches: { create } as unknown as FicheRepository,
        ficheCollectes: {
          findById: async () => ficheCollecte,
        } as unknown as FicheCollecteRepository,
      },
      ACTOR,
      { ficheCollecteId: "fc-1", data: { nom: "Hôtel Anosibe" } },
    );
    expect(create).toHaveBeenCalledWith(
      "org-1",
      expect.objectContaining({
        scopeMode: "restricted",
        chatLinkIds: ["link-1"],
      }),
    );
  });
});
