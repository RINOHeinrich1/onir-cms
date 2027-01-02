import { describe, expect, it, vi } from "vitest";
import { submitLinkFiche } from "@/application/use-cases/fiches-collecte/submit-link-fiche";
import type { ChatLink } from "@/domain/entities/chat";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";

const definitionModel: FicheCollecte = {
  id: "model-1",
  organizationId: "org-1",
  key: "portfolio",
  label: "Portfolio",
  description: "Description",
  intent: "",
  fields: [{ name: "nom", label: "Nom", type: "text", required: true }],
  statuses: [],
  renderTemplate: "{{nom}}",
  instructions: "",
  version: 1,
  ownershipPolicy: "shared",
  createdBy: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const link = {
  id: "link-1",
  organizationId: "org-1",
  actif: true,
  expiresAt: null,
  collectionBinding: {
    ownership: "shared" as const,
    fiches: [
      {
        modelId: "model-1",
        ficheKey: "portfolio",
        label: "Portfolio",
        fields: definitionModel.fields as never,
      },
    ],
  },
} as unknown as ChatLink;

function deps() {
  const created: unknown[] = [];
  const events: unknown[] = [];
  const value = {
    links: {
      reserveFiches: vi.fn(async () => true),
      releaseFiches: vi.fn(async () => undefined),
    },
    ficheCollectes: { findById: vi.fn(async () => definitionModel) },
    fiches: {
      create: vi.fn(async (_org: string, input: unknown) => {
        created.push(input);
        return {
          id: "fiche-1",
          data: { nom: "Awa" },
          qualificationStatusKey: "nouveau",
        };
      }),
    },
    ficheEvents: {
      endpoints: { hasAutomaticTriggers: vi.fn(async () => true) },
      events: { create: vi.fn(async (input: unknown) => void events.push(input)) },
    },
    created,
    events,
  };
  return value;
}

describe("collecte directe de fiches (ADR-0212)", () => {
  it("crée une fiche sans conversation ni appel IA et émet l'événement validé", async () => {
    const d = deps();
    const result = await submitLinkFiche(d as never, {
      link,
      ficheKey: "portfolio",
      values: { nom: "Awa", horsBinding: "ignoré" },
    });
    expect(result).toMatchObject({ ok: true, ficheId: "fiche-1", ficheKey: "portfolio" });
    expect(d.created[0]).toMatchObject({
      conversationId: null,
      appUserId: null,
      ficheCollecteId: "model-1",
      ficheKey: "portfolio",
      data: { nom: "Awa" },
    });
    expect(d.events).toHaveLength(1);
    expect(d.events[0]).toMatchObject({
      eventType: "fiche.validated",
      source: "fiche",
      chatLinkId: "link-1",
      conversationId: null,
      configId: null,
      ficheKey: "portfolio",
    });
  });

  it("refuse un ficheKey hors binding et ne crée rien", async () => {
    const d = deps();
    await expect(
      submitLinkFiche(d as never, { link, ficheKey: "autre", values: { nom: "Awa" } }),
    ).rejects.toThrow("Fiche de collecte introuvable");
    expect(d.fiches.create).not.toHaveBeenCalled();
  });

  it("applique la règle owner : utilisateur requis puis associé", async () => {
    const ownerLink = {
      ...link,
      collectionBinding: { ...link.collectionBinding!, ownership: "owner" as const },
    } as ChatLink;
    const ownerModel = { ...definitionModel, ownershipPolicy: "owner" as const };
    const d = deps();
    d.ficheCollectes.findById = vi.fn(async () => ownerModel) as never;
    await expect(
      submitLinkFiche(d as never, { link: ownerLink, values: { nom: "Awa" } }),
    ).rejects.toThrow("utilisateur inscrit");
    await submitLinkFiche(d as never, {
      link: ownerLink,
      values: { nom: "Awa" },
      appUserId: "user-1",
    });
    expect(d.created[0]).toMatchObject({ appUserId: "user-1", conversationId: null });
  });

  it("associe les pièces jointes directes à la fiche créée", async () => {
    const d = deps();
    const fileModel = {
      ...definitionModel,
      fields: [
        { name: "nom", label: "Nom", type: "text" as const, required: true },
        { name: "cv", label: "CV", type: "file" as const, required: false },
      ],
    };
    const fileLink = {
      ...link,
      collectionBinding: {
        ownership: "shared" as const,
        fiches: [
          {
            modelId: "model-1",
            ficheKey: "portfolio",
            label: "Portfolio",
            fields: fileModel.fields as never,
          },
        ],
      },
    } as ChatLink;
    d.ficheCollectes.findById = vi.fn(async () => fileModel) as never;
    const attachToFiche = vi.fn(async () => undefined);
    const attachment = {
      id: "att-1",
      organizationId: "org-1",
      conversationId: "",
      chatLinkId: "link-1",
      messageId: null,
      fieldName: "cv",
      fieldLabel: "CV",
      originalName: "cv.pdf",
      mime: "application/pdf",
      sizeBytes: 100,
      storageKey: "k",
      sha256: "h",
      createdAt: "2026-01-01T00:00:00.000Z",
    };
    Object.assign(d, {
      attachments: {
        listForLinkAndIds: vi.fn(async () => [attachment]),
        attachToFiche,
      },
    });
    await submitLinkFiche(d as never, {
      link: fileLink,
      values: { nom: "Awa" },
      attachments: [{ attachmentId: "att-1", fieldName: "cv" }],
    });
    expect(attachToFiche).toHaveBeenCalledWith("org-1", "fiche-1", [attachment]);
    expect(d.events[0]).toMatchObject({
      payload: { attachmentCounts: { cv: 1 } },
    });
  });

  it("ne crée pas de fiche si un champ requis manque", async () => {
    const d = deps();
    await expect(submitLinkFiche(d as never, { link, values: {} })).rejects.toThrow();
    expect(d.fiches.create).not.toHaveBeenCalled();
  });
});
