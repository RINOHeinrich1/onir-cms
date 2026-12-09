import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ChatbotDraft,
  ChatbotDraftRepository,
} from "@/application/ports/chatbot-draft-repository";
import type { FicheRepository } from "@/application/ports/fiche-repository";
import {
  createChatbotDraft,
  deleteChatbotDraft,
  listChatbotDrafts,
  updateChatbotDraft,
} from "@/application/use-cases/chatbot-drafts/manage-chatbot-drafts";
import type { ChatbotDataDraft } from "@/components/links/chatbot-data-draft";
import { submitChatbotDataDraft } from "@/components/links/chatbot-data-draft";

const ACTOR = {
  id: "user-1",
  role: "admin",
  organizationId: "org-1",
  isSuperAdmin: false,
} as const;

const READER = { ...ACTOR, id: "user-2", role: "lecteur" } as const;

function memoryDrafts(): ChatbotDraftRepository & { store: Map<string, ChatbotDraft> } {
  const store = new Map<string, ChatbotDraft>();
  let sequence = 0;
  const repo: ChatbotDraftRepository & { store: Map<string, ChatbotDraft> } = {
    store,
    async list(organizationId) {
      return [...store.values()].filter((entry) => entry.organizationId === organizationId);
    },
    async findById(organizationId, id) {
      const found = store.get(id);
      return found !== undefined && found.organizationId === organizationId ? found : null;
    },
    async create(organizationId, input) {
      sequence += 1;
      const draft: ChatbotDraft = {
        id: `draft-${sequence}`,
        organizationId,
        createdBy: input.createdBy,
        label: input.label,
        state: input.state,
        createdAt: new Date(sequence * 1000).toISOString(),
        updatedAt: new Date(sequence * 1000).toISOString(),
      };
      store.set(draft.id, draft);
      return draft;
    },
    async update(organizationId, id, input) {
      const found = store.get(id);
      if (found === undefined || found.organizationId !== organizationId) return null;
      const updated: ChatbotDraft = {
        ...found,
        ...(input.label === undefined ? {} : { label: input.label }),
        ...(input.state === undefined ? {} : { state: input.state }),
        updatedAt: new Date().toISOString(),
      };
      store.set(id, updated);
      return updated;
    },
    async delete(organizationId, id) {
      const found = store.get(id);
      if (found === undefined || found.organizationId !== organizationId) return false;
      return store.delete(id);
    },
  };
  return repo;
}

function memoryTemporaryFiches(ids: string[]) {
  const store = new Set(ids);
  const removed: string[] = [];
  const repo: Pick<FicheRepository, "deleteTemporaryDraft"> = {
    async deleteTemporaryDraft(org, id, creator) {
      if (org !== "org-1" || creator !== "user-1" || id !== "temp" || !store.delete(id))
        return false;
      removed.push(id);
      return true;
    },
  };
  return { repo, removed, store };
}

describe("gestion des brouillons de chatbot", () => {
  it("crée, liste, met à jour et isole par organisation", async () => {
    const drafts = memoryDrafts();
    const created = await createChatbotDraft({ drafts }, ACTOR, {
      label: "  Campagne  ",
      state: { step: 2, label: "Campagne" },
    });
    expect(created).toMatchObject({
      organizationId: "org-1",
      createdBy: "user-1",
      label: "Campagne",
    });
    // Un brouillon n'est jamais un chatbot public : ni jeton, ni URL.
    expect(created).not.toHaveProperty("token");
    expect(created).not.toHaveProperty("url");
    expect((await listChatbotDrafts({ drafts }, ACTOR)).map((entry) => entry.id)).toEqual([
      created.id,
    ]);

    const updated = await updateChatbotDraft({ drafts }, ACTOR, created.id, {
      label: "Campagne v2",
      state: { step: 3 },
    });
    expect(updated.label).toBe("Campagne v2");
    expect(updated.state).toEqual({ step: 3 });

    await expect(updateChatbotDraft({ drafts }, ACTOR, created.id, {})).rejects.toThrow(
      /Aucun champ/,
    );
    await expect(updateChatbotDraft({ drafts }, ACTOR, "inconnu", { label: "x" })).rejects.toThrow(
      /introuvable/,
    );

    await expect(createChatbotDraft({ drafts }, READER, { state: { step: 1 } })).rejects.toThrow(
      /non autorisée/,
    );
  });

  it("supprime le brouillon et uniquement ses photos temporaires", async () => {
    const drafts = memoryDrafts();
    const created = await createChatbotDraft({ drafts }, ACTOR, {
      state: {
        dataDraft: {
          photos: [
            { id: "p1", mediaId: "temp" },
            { id: "p2", mediaId: "already-active" },
            { id: "p3", mediaId: "already-scoped" },
          ],
        },
      },
    });
    const fiches = memoryTemporaryFiches(["temp", "already-active", "already-scoped"]);
    await deleteChatbotDraft({ drafts, fiches: fiches.repo }, ACTOR, created.id);

    expect(await drafts.findById("org-1", created.id)).toBeNull();
    expect(await listChatbotDrafts({ drafts }, ACTOR)).toEqual([]);
    expect(fiches.removed).toEqual(["temp"]);
    expect(fiches.store.has("already-active")).toBe(true);
    expect(fiches.store.has("already-scoped")).toBe(true);
  });

  it("conserve une photo dont la finalisation a échoué", async () => {
    const drafts = memoryDrafts();
    const created = await createChatbotDraft({ drafts }, ACTOR, {
      state: { dataDraft: { photos: [{ id: "p1", mediaId: "temp" }] } },
    });
    const fiches = memoryTemporaryFiches(["temp"]);
    await deleteChatbotDraft({ drafts, fiches: fiches.repo }, ACTOR, created.id, {
      keepFicheIds: ["temp"],
    });

    expect(await drafts.findById("org-1", created.id)).toBeNull();
    expect(fiches.store.has("temp")).toBe(true);
    expect(fiches.removed).toEqual([]);
  });

  it("refuse la suppression d'un brouillon inconnu", async () => {
    const drafts = memoryDrafts();
    await expect(deleteChatbotDraft({ drafts }, ACTOR, "inconnu")).rejects.toThrow(/introuvable/);
  });
});

describe("finalisation des données du brouillon", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function draft(): ChatbotDataDraft {
    return {
      records: [
        { id: "c1", modelKey: "connaissances", data: { titre: "Titre", contenu: "Contenu" } },
        {
          id: "l1",
          modelKey: "liens",
          data: { libelle: "Lien", url: "https://example.com", description: "Description" },
        },
        {
          id: "p1",
          modelKey: "photos",
          data: { libelle: "Photo", description: "Desc" },
          ficheId: "media-1",
        },
        { id: "h1", modelKey: "hotels", data: { nom: "Tana", chambres: 12 } },
      ],
    };
  }

  it("rattache connaissances, liens et finalise la photo temporaire", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const path = String(url);
        calls.push({ url: path, init: init ?? {} });
        if (path === "/api/fiches-collecte")
          return new Response(
            JSON.stringify({
              fiches: [
                { id: "mk", key: "connaissances" },
                { id: "ml", key: "liens" },
                { id: "mp", key: "photos" },
                { id: "mh", key: "hotels" },
              ],
            }),
          );
        if (path === "/api/fiches" && init?.method === "POST")
          return new Response(JSON.stringify({ fiche: { id: "new" } }), { status: 201 });
        return new Response(null, { status: 200 });
      }),
    );

    const result = await submitChatbotDataDraft(draft(), "link-1");

    expect(result).toEqual({
      created: 4,
      updated: 0,
      skipped: [],
      failures: [],
      failedFicheIds: [],
    });
    const created = calls.filter(
      (call) => call.url === "/api/fiches" && call.init.method === "POST",
    );
    expect(created).toHaveLength(3);
    expect(created.some((call) => String(call.init.body).includes("chambres"))).toBe(true);
    const connaissance = created.find((call) => String(call.init.body).includes("Titre"));
    expect(connaissance).toBeDefined();
    const lien = created.find((call) => {
      try {
        return (
          (JSON.parse(String(call.init.body)) as { data?: { url?: string } }).data?.url ===
          "https://example.com"
        );
      } catch {
        return false;
      }
    });
    expect(lien).toBeDefined();
    expect(JSON.parse(String(lien?.init.body))).toMatchObject({
      data: { libelle: "Lien", url: "https://example.com" },
      chatLinkIds: ["link-1"],
    });
    const photo = calls.find((call) => call.url === "/api/fiches/media-1");
    expect(photo?.init.method).toBe("PATCH");
    expect(JSON.parse(String(photo?.init.body))).toMatchObject({
      scopeMode: "restricted",
      chatLinkIds: ["link-1"],
    });
  });

  it("signale explicitement l'échec de finalisation d'une photo (après retry)", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        calls.push(String(url));
        return new Response(JSON.stringify({ error: "indisponible" }), { status: 500 });
      }),
    );

    const result = await submitChatbotDataDraft(
      {
        records: [
          {
            id: "p1",
            modelKey: "photos",
            data: { libelle: "Photo", description: "" },
            ficheId: "media-1",
          },
        ],
      },
      "link-1",
    );

    expect(result.created).toBe(0);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]).toMatch(/Photo/);
    expect(result.failedFicheIds).toEqual(["media-1"]);
    expect(calls.filter((url) => url === "/api/fiches/media-1")).toHaveLength(1);
  });
});
