import { describe, expect, it, vi } from "vitest";
import { conversationSourcePayload } from "@/application/use-cases/chat/conversation-source-dto";
import {
  conversationSourceContext,
  projectConversationSource,
} from "@/application/use-cases/chat/conversation-source-projection";
import {
  projectLegacySources,
  toLegacyMessageMedia,
} from "@/application/use-cases/chat/legacy-source-projection";
import { parseConversationSources } from "@/domain/conversation-sources";
import type { Fiche } from "@/domain/entities/fiche";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import { parseMessageBlocks } from "@/domain/tool-blocks";
import { verifySourceResourceAccess } from "@/lib/conversation-source-token";

vi.mock("@/infrastructure/config/app-secrets", () => ({
  sessionSecret: () => "source-test-secret",
}));

const org = "11111111-1111-1111-1111-111111111111";
const linkId = "22222222-2222-2222-2222-222222222222";
const sourceId = "33333333-3333-3333-3333-333333333333";
const key = `orgs/${org}/44444444-4444-4444-4444-444444444444.png`;
const at = new Date(0).toISOString();
const model: FicheCollecte = {
  id: "model",
  organizationId: org,
  key: "produits",
  label: "Produits",
  description: "",
  intent: "",
  instructions: "",
  renderTemplate: "",
  statuses: [],
  version: 1,
  createdBy: null,
  createdAt: at,
  updatedAt: at,
  fields: [
    { name: "nom", label: "Nom", type: "text", required: true },
    { name: "prix", label: "Prix", type: "number", required: false, unit: "Ar" },
    { name: "photo", label: "Photo", type: "image", required: false },
    { name: "galerie", label: "Galerie", type: "image", required: false },
    { name: "interne", label: "Interne", type: "text", required: false },
    { name: "autre", label: "Autre", type: "image", required: false },
  ],
};
const fiche: Fiche = {
  id: sourceId,
  organizationId: org,
  conversationId: null,
  prospectId: null,
  createdBy: null,
  archivee: false,
  createdAt: at,
  data: {
    nom: "Chaise",
    prix: "150000",
    photo: key,
    galerie: ["https://example.com/a.png", "https://example.com/b.png"],
    interne: "note privée",
    autre: "javascript:alert(1)",
    nonDeclare: "secret",
  },
};

function projected() {
  return projectConversationSource(fiche, model, linkId);
}

describe("sources conversationnelles génériques", () => {
  it("conserve la structure métier, le nombre et les ressources multiples", () => {
    const source = projected();
    expect(source.modelKey).toBe("produits");
    expect(source.fields.map((field) => field.key)).toEqual([
      "nom",
      "prix",
      "photo",
      "galerie",
      "interne",
    ]);
    expect(source.fields.find((field) => field.key === "prix")?.value).toBe(150000);
    expect(source.fields.find((field) => field.key === "galerie")?.value).toEqual([
      "https://example.com/a.png",
      "https://example.com/b.png",
    ]);
    expect(JSON.stringify(source)).not.toContain(key);
  });
  it("expose les métadonnées sans annoncer une inspection binaire", () => {
    const context = conversationSourceContext(projected(), ["photo"]);
    expect(context).toContain(
      "Ressource référencée, disponibilité à vérifier, contenu binaire non inspecté",
    );
    expect(context).not.toContain("onir-resource:");
    expect(context).not.toContain(key);
  });
  it("persiste les sources puis les restitue sans bloc interne ni clé brute", () => {
    const source = projected();
    const blocks = parseMessageBlocks([
      {
        type: "conversation_sources",
        contractVersion: 1,
        sources: [{ ...source, fields: source.fields.filter((field) => field.key === "photo") }],
      },
    ]);
    const payload = conversationSourcePayload(blocks, org);
    expect(payload.blocks).toEqual([]);
    const value = payload.sources?.[0]?.fields[0]?.value;
    expect(typeof value).toBe("string");
    expect(JSON.stringify(payload)).not.toContain(key);
    expect(JSON.stringify(payload)).not.toContain("onir-resource:");
    const url = new URL(String(value), "https://onir.invalid");
    const access = {
      organizationId: org,
      linkId,
      sourceId,
      modelKey: "produits",
      fieldKey: "photo",
      digest: url.searchParams.get("digest") ?? "",
    };
    const token = url.searchParams.get("t") ?? "";
    expect(verifySourceResourceAccess(access, token)).toBe(true);
    expect(verifySourceResourceAccess({ ...access, fieldKey: "autre" }, token)).toBe(false);
    expect(conversationSourcePayload(blocks).sources).toBeUndefined();
  });
  it("écarte une valeur non conforme au contrat", () => {
    expect(
      parseConversationSources([
        {
          id: "x",
          modelKey: "y",
          label: "Y",
          fields: [{ key: "x", label: "X", type: "text", value: { secret: true } }],
        },
      ]),
    ).toEqual([]);
  });
});

describe("adaptateur historique soumis aux politiques explicites", () => {
  const photoModel: FicheCollecte = {
    ...model,
    key: "photos",
    label: "Photos",
    fields: [
      { name: "libelle", label: "Libellé", type: "text", required: true },
      { name: "description", label: "Description", type: "textarea", required: false },
      { name: "fichier", label: "Fichier", type: "file", required: false },
    ],
  };
  const photo: Fiche = {
    ...fiche,
    data: { libelle: "LIBELLE-EXCLU", description: "DESCRIPTION-EXCLUE", fichier: key },
  };

  it("ne fabrique pas de capacité photo sans champ public et respecte une liste explicite vide", () => {
    const legacy = projectLegacySources([{ fiche: photo, model: photoModel }], [], org, linkId);
    expect(legacy.medias).toEqual([]);
    const denied = projectLegacySources(
      [{ fiche: photo, model: photoModel, publicFields: [], explicitPolicy: true }],
      [],
      org,
      linkId,
    );
    expect(denied.medias).toEqual([]);
  });

  it("signe les photos autorisées par publicFields historique sur la route générique", () => {
    const result = projectLegacySources(
      [{ fiche: photo, model: photoModel, publicFields: ["fichier", "libelle"] }],
      [],
      org,
      linkId,
    );
    expect(result.medias).toHaveLength(1);
    const media = result.medias[0];
    if (media === undefined) throw new Error("Photo attendue");
    const dto = toLegacyMessageMedia(media);
    const url = new URL(dto.url, "https://onir.invalid");
    expect(url.pathname).toBe("/api/chat/source-resource");
    expect(dto.libelle).toBe("LIBELLE-EXCLU");
    expect(media.type).toBe("photo");
    if (media.type !== "photo") throw new Error("Photo attendue");
    expect(verifySourceResourceAccess(media.sourceAccess, url.searchParams.get("t") ?? "")).toBe(
      true,
    );
  });

  it("écarte les anciennes photos dont la clé appartient à une autre organisation", () => {
    const foreign = { ...photo, data: { ...photo.data, fichier: key.replace(org, linkId) } };
    expect(
      projectLegacySources(
        [{ fiche: foreign, model: photoModel, publicFields: ["fichier"] }],
        [],
        org,
        linkId,
      ).medias,
    ).toEqual([]);
  });

  it("ne restitue que les métadonnées autorisées et utilise une capacité liée au champ", () => {
    const result = projectLegacySources(
      [{ fiche: photo, model: photoModel, publicFields: ["fichier"], explicitPolicy: true }],
      [],
      org,
      linkId,
    );
    expect(result.medias).toHaveLength(1);
    expect(result.medias[0]?.libelle).toBe("Photos");
    expect(result.medias[0]?.description).toBe("");
    expect(result.medias[0]?.sourceAccess).toEqual(
      expect.objectContaining({ organizationId: org, sourceId, linkId, fieldKey: "fichier" }),
    );
    expect(JSON.stringify(result)).not.toContain("LIBELLE-EXCLU");
    expect(JSON.stringify(result)).not.toContain("DESCRIPTION-EXCLUE");
  });

  it("conserve les liens historiques valides sans réintroduire une route spécialisée", () => {
    const linkModel = { ...photoModel, key: "liens", label: "Liens" };
    const link = { ...photo, data: { libelle: "Site", url: "https://example.com" } };
    const result = projectLegacySources([{ fiche: link, model: linkModel }], [], org, linkId);
    expect(result.medias.map(toLegacyMessageMedia)).toEqual([
      {
        id: link.legacyId ?? link.id,
        type: "lien",
        libelle: "Site",
        url: "https://example.com",
        mime: null,
      },
    ]);
    const invalid = { ...link, data: { ...link.data, url: "javascript:alert(1)" } };
    expect(
      projectLegacySources([{ fiche: invalid, model: linkModel }], [], org, linkId).medias,
    ).toEqual([]);
  });

  it("ne publie pas une citation explicite quand son titre n'est pas restituable", () => {
    const result = projectLegacySources(
      [
        {
          fiche,
          model: { ...model, key: "connaissances" },
          publicFields: [],
          explicitPolicy: true,
        },
      ],
      [],
      org,
      linkId,
    );
    expect(result.connaissances).toEqual([]);
  });
});
