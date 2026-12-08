import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";
import type { Fiche } from "@/domain/entities/fiche";
import {
  pgUnifiedConnaissanceRepository,
  pgUnifiedMediaRepository,
} from "@/infrastructure/db/unified-fiche-runtime-repository";

const { listForModelRuntime } = vi.hoisted(() => ({ listForModelRuntime: vi.fn() }));
vi.mock("@/infrastructure/db/fiche-repository", () => ({
  pgFicheRepository: () => ({ listForModelRuntime }),
}));
vi.mock("@/infrastructure/db/connaissance-repository", () => ({
  pgConnaissanceRepository: () => ({}),
}));
vi.mock("@/infrastructure/db/media-repository", () => ({
  pgMediaRepository: () => ({}),
}));

const pool = {} as Pool;
const fiche: Fiche = {
  id: "fiche-1",
  legacyId: "old-1",
  organizationId: "org-1",
  conversationId: null,
  prospectId: null,
  createdBy: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  archivee: false,
  data: {
    titre: "Titre",
    contenu: "Contenu",
    libelle: "Photo",
    fichier: "photo.png",
    url: "https://example.org",
  },
};

describe("compatibilité runtime : lecteur générique des fiches", () => {
  it("délègue le scope et la sélection des connaissances au lecteur générique", async () => {
    listForModelRuntime.mockReset().mockResolvedValue([fiche]);
    const repo = pgUnifiedConnaissanceRepository(pool);
    const rows = await repo.listActivesForChatLinkSelection?.("org-1", "link-1", ["old-1"]);
    expect(listForModelRuntime).toHaveBeenCalledExactlyOnceWith(
      "org-1",
      "link-1",
      "connaissances",
      ["old-1"],
    );
    expect(rows).toEqual([
      expect.objectContaining({
        id: "old-1",
        ficheId: "fiche-1",
        titre: "Titre",
        contenu: "Contenu",
      }),
    ]);
  });

  it("préserve le contrat de sélection historique vide et la projection média", async () => {
    listForModelRuntime.mockReset().mockResolvedValue([fiche]);
    const repo = pgUnifiedMediaRepository(pool);
    const photos = await repo.listActivesByTypeForChatLinkSelection?.(
      "org-1",
      "photo",
      "link-1",
      [],
    );
    expect(listForModelRuntime).toHaveBeenCalledExactlyOnceWith("org-1", "link-1", "photos", null);
    expect(photos).toEqual([
      expect.objectContaining({
        id: "old-1",
        ficheId: "fiche-1",
        fichier: "photo.png",
        url: null,
      }),
    ]);
    listForModelRuntime.mockClear();
    const liens = await repo.listActivesByTypeForChatLink?.("org-1", "lien", "link-1");
    expect(listForModelRuntime).toHaveBeenCalledExactlyOnceWith("org-1", "link-1", "liens", null);
    expect(liens).toEqual([
      expect.objectContaining({
        id: "old-1",
        ficheId: "fiche-1",
        fichier: null,
        url: "https://example.org",
      }),
    ]);
  });
});
