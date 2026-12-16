import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pgAppUserRepository } from "@/infrastructure/db/app-user-repository";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgChatOperatorScopeRepository } from "@/infrastructure/db/chat-operator-scope-repository";
import { pgConfidentialiteRepository } from "@/infrastructure/db/confidentialite-repository";
import { pgConversationRepository } from "@/infrastructure/db/conversation-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { addMembership, makeOrganization, makeUser, setupDb } from "./helpers/db";

let pool: Pool;
let orgA: string;
let orgB: string;

function linkInput(tokenHash: string) {
  return {
    tokenHash,
    tokenEnc: "enc",
    label: tokenHash,
    type: "standard" as const,
    surface: "page" as const,
    identificationMode: "contact" as const,
    appUserId: null,
    createdBy: null,
    expiresAt: null,
    sources: { connaissances: true, phototheque: true, lien: true },
    confidentialiteId: null,
    userStateEnabled: false,
    visualTemplateId: null,
    visualTemplateVersion: null,
    visualTemplateConfig: {},
    visualTemplateParams: {},
    widgetConfig: {},
    aiProviderId: null,
    aiModel: null,
  };
}

beforeAll(async () => {
  pool = await setupDb();
  orgA = await makeOrganization(pool, "Org A");
  orgB = await makeOrganization(pool, "Org B");
  const userA = await makeUser(pool, "a@example.com");
  const userB = await makeUser(pool, "b@example.com");
  await addMembership(pool, orgA, userA);
  await addMembership(pool, orgB, userB);
});

afterAll(async () => {
  await pool.end();
});

describe("isolation croisée SQL — appUsers", () => {
  it("findById / list / update / delete scopés", async () => {
    const repo = pgAppUserRepository(pool);
    const base = {
      nom: "Nom",
      prenom: "Prénom",
      nature: "physique" as const,
      email: "",
      activite: "",
      fonction: "",
      detail: "",
      createdBy: null,
    };
    const links = pgChatLinkRepository(pool);
    const linkA = await links.create(orgA, linkInput("hash-app-user-a"));
    const linkB = await links.create(orgB, linkInput("hash-app-user-b"));
    const a = await repo.create(orgA, { ...base, email: "a@p.com", lienId: linkA.id });
    const b = await repo.create(orgB, { ...base, email: "b@p.com", lienId: linkB.id });

    expect(await repo.findById(orgA, b.id)).toBeNull();
    expect((await repo.list(orgA)).map((row) => row.id)).toEqual([a.id]);
    expect(await repo.update(orgA, b.id, { nom: "piraté" })).toBeNull();
    expect((await repo.findById(orgB, b.id))?.nom).toBe("Nom");
    expect(await repo.delete(orgA, b.id)).toBe(false);
    expect(await repo.findById(orgB, b.id)).not.toBeNull();
    // Unicité par organisation : même email autorisé dans deux organisations.
    const aBis = await repo.create(orgB, {
      ...base,
      email: "a@p.com",
      lienId: linkB.id,
    });
    expect(aBis.organizationId).toBe(orgB);
    await links.delete(orgA, linkA.id);
    await links.delete(orgB, linkB.id);
  });
});

describe("filtre d'origine SQL — appUsers", () => {
  it("sépare les manuels des utilisateurs issus d'un libellé de lien", async () => {
    const links = pgChatLinkRepository(pool);
    const appUsers = pgAppUserRepository(pool);
    const link = await links.create(orgA, linkInput("hash-origine"));
    const linkB = await links.create(orgB, linkInput("hash-origine-b"));
    const base = {
      nom: "Filtre",
      prenom: "Origine",
      nature: "physique" as const,
      activite: "",
      fonction: "",
      detail: "",
      createdBy: null,
    };
    const manual = await appUsers.create(orgA, {
      ...base,
      email: "manuel-filtre@example.com",
      lienId: link.id,
    });
    const viaLink = await appUsers.create(orgA, {
      ...base,
      email: "lien-filtre@example.com",
      origine: "libre",
      lienId: link.id,
    });
    await appUsers.create(orgB, {
      ...base,
      email: "lien-filtre-b@example.com",
      origine: "libre",
      lienId: linkB.id,
    });

    const manuels = await appUsers.list(orgA, { kind: "manuel" });
    expect(manuels.map((row) => row.id)).toContain(manual.id);
    expect(manuels.map((row) => row.id)).not.toContain(viaLink.id);
    expect(
      (await appUsers.list(orgA, { kind: "lien", label: "hash-origine" })).map((row) => row.id),
    ).toEqual([viaLink.id]);
    expect(await appUsers.listLinkLabels(orgA)).toEqual(["hash-origine"]);

    await appUsers.delete(orgA, manual.id);
    await appUsers.delete(orgA, viaLink.id);
    await links.delete(orgA, link.id);
    await links.delete(orgB, linkB.id);
  });
});

describe("isolation croisée SQL — liens et conversations", () => {
  it("liens scopés, token global porteur d'organisation", async () => {
    const repo = pgChatLinkRepository(pool);
    const a = await repo.create(orgA, linkInput("hash-a"));
    const b = await repo.create(orgB, linkInput("hash-b"));

    expect(await repo.findById(orgA, b.id)).toBeNull();
    expect((await repo.list(orgA)).map((row) => row.id)).toEqual([a.id]);
    expect((await repo.findByTokenHash("hash-b"))?.organizationId).toBe(orgB);
    expect(
      await repo.updateDetails(orgA, b.id, {
        label: "piraté",
        surface: "page" as const,
        identificationMode: "contact",
        expiresAt: null,
        sources: { connaissances: true, phototheque: true, lien: true },
        confidentialiteId: null,
        userStateEnabled: false,
        visualTemplateId: null,
        visualTemplateVersion: null,
        visualTemplateConfig: {},
        visualTemplateParams: {},
        widgetConfig: {},
        aiProviderId: null,
        aiModel: null,
      }),
    ).toBeNull();
    expect(await repo.delete(orgA, b.id)).toBe(false);
  });

  it("messages : aucune lecture/écriture croisée", async () => {
    const links = pgChatLinkRepository(pool);
    const conversations = pgConversationRepository(pool);
    const linkA = await links.create(orgA, linkInput("hash-c"));
    const linkB = await links.create(orgB, linkInput("hash-d"));
    const convA = await conversations.create(orgA, {
      linkId: linkA.id,
      visitorNom: "",
      visitorEmail: "",
      visitorContacts: [],
      appUserId: null,
      consentementAt: null,
      confidentialiteId: null,
    });
    const convB = await conversations.create(orgB, {
      linkId: linkB.id,
      visitorNom: "",
      visitorEmail: "",
      visitorContacts: [],
      appUserId: null,
      consentementAt: null,
      confidentialiteId: null,
    });
    const msgB = await conversations.appendMessage(orgB, convB.id, "user", "secret B");

    expect(await conversations.findById(orgA, convB.id)).toBeNull();
    expect((await conversations.listWithDetails(orgA, "toutes")).map((row) => row.id)).toEqual([
      convA.id,
    ]);
    expect(await conversations.countByStatut(orgA)).toEqual({ enCours: 1, finalisees: 0 });
    expect(await conversations.countByStatut(orgB)).toEqual({ enCours: 1, finalisees: 0 });
    expect(
      (await conversations.listWithDetails(orgA, "toutes", "hash-c")).map((row) => row.id),
    ).toEqual([convA.id]);
    expect(await conversations.listWithDetails(orgA, "toutes", "hash-d")).toEqual([]);
    await conversations.markFinalisee(orgA, convA.id);
    expect(await conversations.countByStatut(orgA)).toEqual({ enCours: 0, finalisees: 1 });
    expect(await conversations.listMessages(orgA, convB.id)).toEqual([]);
    expect(await conversations.findMessage(orgA, msgB.id)).toBeNull();
    expect(await conversations.setMessageMedias(orgA, msgB.id, [])).toBeNull();
    await expect(
      conversations.appendMessage(orgA, convB.id, "user", "intrusion"),
    ).rejects.toThrow();
  });

  it("périmètre de liens : liste et détail filtrés (ADR-0043)", async () => {
    const links = pgChatLinkRepository(pool);
    const conversations = pgConversationRepository(pool);
    const link1 = await links.create(orgA, linkInput("hash-scope-1"));
    const link2 = await links.create(orgA, linkInput("hash-scope-2"));
    const conv1 = await conversations.create(orgA, {
      linkId: link1.id,
      visitorNom: "",
      visitorEmail: "",
      visitorContacts: [],
      appUserId: null,
      consentementAt: null,
      confidentialiteId: null,
    });
    const conv2 = await conversations.create(orgA, {
      linkId: link2.id,
      visitorNom: "",
      visitorEmail: "",
      visitorContacts: [],
      appUserId: null,
      consentementAt: null,
      confidentialiteId: null,
    });

    expect(
      (await conversations.listWithDetails(orgA, "toutes", null, [link1.id])).map((row) => row.id),
    ).toEqual([conv1.id]);
    expect(await conversations.findById(orgA, conv2.id, [link1.id])).toBeNull();
    expect(await conversations.findById(orgA, conv2.id, [link1.id, link2.id])).not.toBeNull();
    expect(await conversations.listWithDetails(orgA, "toutes", null, [])).toEqual([]);
  });

  it("intervention humaine : message opérateur, prise en main et retour IA", async () => {
    const links = pgChatLinkRepository(pool);
    const conversations = pgConversationRepository(pool);
    const link = await links.create(orgA, linkInput("hash-intervention"));
    const operator = await makeUser(pool, "intervention@example.com", { role: "operateur" });
    await addMembership(pool, orgA, operator, "operateur");
    const conv = await conversations.create(orgA, {
      linkId: link.id,
      visitorNom: "Jean",
      visitorEmail: "jean@example.com",
      visitorContacts: [],
      appUserId: null,
      consentementAt: null,
      confidentialiteId: null,
    });

    const result = await conversations.appendOperatorMessage(
      orgA,
      conv.id,
      "Je prends le relais.",
      operator,
    );
    expect(result?.message.role).toBe("operator");
    expect(result?.message.authorUserId).toBe(operator);
    expect(result?.conversation.interventionMode).toBe("human");
    expect(result?.conversation.assignedUserId).toBe(operator);

    const after = result?.message.createdAt ?? null;
    expect((await conversations.listMessagesAfter(orgA, conv.id, after)).length).toBe(1);
    const later = after === null ? null : new Date(new Date(after).getTime() + 1000).toISOString();
    expect(await conversations.listMessagesAfter(orgA, conv.id, later)).toEqual([]);
    expect((await conversations.listMessagesAfter(orgA, conv.id, null)).length).toBe(1);

    const released = await conversations.releaseConversation(orgA, conv.id);
    expect(released?.interventionMode).toBe("ai");
    expect(released?.assignedUserId).toBeNull();
    expect(released?.lastOperatorUserId).toBe(operator);
    expect(released?.lastOperatorName).toContain("intervention@example.com");
  });

  it("portée opérateur : défaut tous, puis restriction persistée", async () => {
    const links = pgChatLinkRepository(pool);
    const scopes = pgChatOperatorScopeRepository(pool);
    const link = await links.create(orgA, linkInput("hash-operator-scope"));
    const operator = await makeUser(pool, "operateur@example.com", { role: "operateur" });
    await addMembership(pool, orgA, operator, "operateur");

    expect(await scopes.findForUser(orgA, operator)).toBeNull();
    expect(
      await scopes.setForUser(orgA, operator, { allLinks: false, linkIds: [link.id] }),
    ).toEqual({ allLinks: false, linkIds: [link.id] });
    expect(await scopes.findForUser(orgA, operator)).toEqual({
      allLinks: false,
      linkIds: [link.id],
    });
    expect(await scopes.setForUser(orgA, operator, { allLinks: true, linkIds: [] })).toEqual({
      allLinks: true,
      linkIds: [],
    });
    expect(await scopes.findForUser(orgA, operator)).toEqual({ allLinks: true, linkIds: [] });
  });
});

describe("isolation croisée SQL — fiches et confidentialités", () => {
  it("fiches scopées", async () => {
    const links = pgChatLinkRepository(pool);
    const conversations = pgConversationRepository(pool);
    const fiches = pgFicheRepository(pool);
    const linkA = await links.create(orgA, linkInput("hash-e"));
    const linkB = await links.create(orgB, linkInput("hash-f"));
    const convA = await conversations.create(orgA, {
      linkId: linkA.id,
      visitorNom: "",
      visitorEmail: "",
      visitorContacts: [],
      appUserId: null,
      consentementAt: null,
      confidentialiteId: null,
    });
    const convB = await conversations.create(orgB, {
      linkId: linkB.id,
      visitorNom: "",
      visitorEmail: "",
      visitorContacts: [],
      appUserId: null,
      consentementAt: null,
      confidentialiteId: null,
    });
    const ficheA = await fiches.create(orgA, {
      conversationId: convA.id,
      appUserId: null,
      createdBy: null,
      data: {},
    });
    const ficheB = await fiches.create(orgB, {
      conversationId: convB.id,
      appUserId: null,
      createdBy: null,
      data: {},
    });

    expect(await fiches.findById(orgA, ficheB.id)).toBeNull();
    expect((await fiches.list(orgA, "toutes")).map((row) => row.id)).toEqual([ficheA.id]);
    expect((await fiches.list(orgA, "toutes", "hash-e")).map((row) => row.id)).toEqual([ficheA.id]);
    expect(await fiches.list(orgA, "toutes", "hash-f")).toEqual([]);
    expect(await fiches.setArchivee(orgA, ficheB.id, true)).toBeNull();
  });

  it("confidentialités : unicités et accès locaux", async () => {
    const confidentialites = pgConfidentialiteRepository(pool);

    const pa = await confidentialites.create(orgA, {
      titre: "Politique",
      texte: "A",
      lien: "",
      actif: true,
      createdBy: null,
    });
    const pb = await confidentialites.create(orgB, {
      titre: "Politique",
      texte: "B",
      lien: "",
      actif: true,
      createdBy: null,
    });
    expect((await confidentialites.findByTitre(orgA, "Politique"))?.id).toBe(pa.id);
    expect(await confidentialites.findById(orgA, pb.id)).toBeNull();
    expect(await confidentialites.delete(orgA, pb.id)).toBe(false);
    await expect(
      confidentialites.create(orgA, {
        titre: "Politique",
        texte: "Doublon",
        lien: "",
        actif: true,
        createdBy: null,
      }),
    ).rejects.toThrow();
  });
});

describe("contraintes physiques", () => {
  it("FK composite : une conversation org A ne peut pas référencer un lien org B", async () => {
    const links = pgChatLinkRepository(pool);
    const linkB = await links.create(orgB, linkInput("hash-g"));
    await expect(
      pool.query(`INSERT INTO conversations (organization_id, link_id) VALUES ($1, $2)`, [
        orgA,
        linkB.id,
      ]),
    ).rejects.toThrow();
  });

  it("token de lien unique globalement", async () => {
    const links = pgChatLinkRepository(pool);
    await links.create(orgA, linkInput("hash-unique"));
    await expect(links.create(orgB, linkInput("hash-unique"))).rejects.toThrow();
  });
});
