import { describe, expect, it, vi } from "vitest";
import { conversationSourcePayload } from "@/application/use-cases/chat/conversation-source-dto";
import {
  conversationSourceContext,
  conversationSourcePaths,
  projectConversationSource,
  publicConversationSource,
} from "@/application/use-cases/chat/conversation-source-projection";
import { listSourceFieldPaths, resolveSourcePathUsage } from "@/domain/conversation-source-fields";
import {
  conversationSourcesBlock,
  isSourceObject,
  MAX_SOURCE_ROWS,
  parseConversationSources,
  parseStoredSourceResource,
} from "@/domain/conversation-sources";
import type { TemplateField } from "@/domain/entities/chat-template";
import type { ChatbotDataSource } from "@/domain/entities/chatbot-information";
import type { Fiche } from "@/domain/entities/fiche";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import { parseMessageBlocks } from "@/domain/tool-blocks";

vi.mock("@/infrastructure/config/app-secrets", () => ({
  sessionSecret: () => "source-test-secret",
}));

const org = "11111111-1111-1111-1111-111111111111";
const link = "22222222-2222-2222-2222-222222222222";
const at = new Date(0).toISOString();
const internal = `orgs/${org}/33333333-3333-3333-3333-333333333333.png`;
function field(name: string, type: TemplateField["type"], ficheKey?: string): TemplateField {
  return {
    name,
    label: name,
    type,
    required: false,
    ...(ficheKey === undefined ? {} : { ficheKey }),
  };
}
function model(key: string, fields: TemplateField[]): FicheCollecte {
  return {
    id: key,
    key,
    label: key,
    fields,
    organizationId: org,
    description: "",
    intent: "",
    instructions: "",
    renderTemplate: "",
    statuses: [],
    version: 1,
    createdBy: null,
    createdAt: at,
    updatedAt: at,
  };
}
const root = model("produits", [
  field("nom", "text"),
  field("details", "fiche", "details"),
  field("variantes", "tableau_de_fiches", "variante"),
]);
const details = model("details", [
  field("poids", "number"),
  field("secret", "text"),
  field("note", "text"),
  field("dimensions", "fiche", "dimensions"),
]);
const dimensions = model("dimensions", [
  field("largeur", "number"),
  field("cycle", "fiche", "produits"),
]);
const variant = model("variante", [
  field("couleur", "text"),
  field("photo", "image"),
  field("interne", "file"),
]);
const models = [root, details, dimensions, variant];
const fiche: Fiche = {
  id: "produit",
  organizationId: org,
  conversationId: null,
  prospectId: null,
  createdBy: null,
  archivee: false,
  createdAt: at,
  data: {
    nom: "Chaise",
    details: {
      poids: "12",
      secret: "SECRET",
      note: "NOTE-CONTEXTE",
      inconnu: "INCONNU",
      dimensions: { largeur: 50, cycle: { nom: "CYCLE" } },
    },
    variantes: [
      { couleur: "rouge", photo: "https://example.com/rouge.png", interne: internal },
      { couleur: "bleu", photo: "javascript:alert(1)" },
      "invalide",
    ],
  },
};
const policy: ChatbotDataSource = {
  enabled: true,
  mode: "all",
  ficheIds: [],
  fieldUsage: {
    nom: "context_and_source",
    details: "context_and_source",
    "details.poids": "context_and_source",
    "details.note": "context",
    "details.dimensions": "context_and_source",
    "details.dimensions.largeur": "context_and_source",
    "details.dimensions.cycle": "context_and_source",
    "details.dimensions.cycle.nom": "context_and_source",
    variantes: "context_and_source",
    "variantes.couleur": "context_and_source",
    "variantes.photo": "context_and_source",
    "variantes.interne": "context_and_source",
  },
};
const project = (p = policy, data = fiche.data, schemas = models) =>
  projectConversationSource({ ...fiche, data }, root, link, { models: schemas, policy: p });

describe("sources imbriquées v2", () => {
  it("préserve les objets et lignes, les nombres et les images externes sans identité enfant", () => {
    const source = project();
    const object = source.fields.find((entry) => entry.key === "details")?.value;
    expect(isSourceObject(object)).toBe(true);
    if (!isSourceObject(object)) throw new Error("objet attendu");
    expect(object.fields[0]?.value).toBe(12);
    expect(Object.hasOwn(object, "id")).toBe(false);
    const rows = source.fields.find((entry) => entry.key === "variantes")?.value;
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).toContain("https://example.com/rouge.png");
    expect(JSON.stringify(rows)).not.toContain("javascript:");
    expect(JSON.stringify(source)).not.toContain(internal);
    expect(JSON.stringify(source)).toContain("variantes[0].interne");
    expect(JSON.stringify(source)).not.toContain("SECRET");
    expect(JSON.stringify(source)).not.toContain("INCONNU");
    expect(JSON.stringify(source)).not.toContain("CYCLE");
  });
  it("sépare les descendants de contexte et les descendants publics", () => {
    const source = project();
    const visible = publicConversationSource(source, policy);
    expect(JSON.stringify(visible)).not.toContain("NOTE-CONTEXTE");
    const context = conversationSourceContext(source, conversationSourcePaths(visible));
    expect(context).toContain("NOTE-CONTEXTE");
    expect(context).not.toContain("SECRET");
    expect(context).not.toContain(internal);
    expect(context).not.toContain("onir-resource-v2:");
    expect(context).toContain('"restituable":false');
  });
  it("borne les descendants par le parent et exclut les chemins nouveaux", () => {
    const p: ChatbotDataSource = {
      ...policy,
      fieldUsage: { ...policy.fieldUsage, details: "context", variantes: "excluded" },
    };
    expect(resolveSourcePathUsage(p, "details.poids")).toBe("context");
    expect(resolveSourcePathUsage(p, "details.secret")).toBe("excluded");
    expect(resolveSourcePathUsage(p, "variantes.photo")).toBe("excluded");
    const source = project(p);
    expect(source.fields.map((entry) => entry.key)).toEqual(["nom", "details"]);
    expect(publicConversationSource(source, p)?.fields.map((entry) => entry.key)).toEqual(["nom"]);
  });
  it("n'élargit pas les anciennes politiques et ignore les schémas absents", () => {
    const legacy: ChatbotDataSource = {
      enabled: true,
      mode: "all",
      ficheIds: [],
      publicFields: ["nom", "details", "variantes"],
    };
    expect(project(legacy).fields.map((entry) => entry.key)).toEqual(["nom"]);
    expect(project(policy, fiche.data, [root]).fields.map((entry) => entry.key)).toEqual(["nom"]);
  });
  it("déclare les chemins dans l'UI sans développer les cycles", () => {
    const paths = listSourceFieldPaths(root, models).map((entry) => entry.path);
    expect(paths).toContain("details.dimensions.largeur");
    expect(paths).toContain("variantes.photo");
    expect(paths).not.toContain("details.dimensions.cycle.nom");
  });
  it("borne les collections et le budget récursif", () => {
    const source = project(policy, {
      nom: "Chaise",
      variantes: Array.from({ length: 100 }, () => ({ couleur: "rouge" })),
    });
    expect(source.fields.find((entry) => entry.key === "variantes")?.value).toHaveLength(
      MAX_SOURCE_ROWS,
    );
    const large = project(policy, {
      nom: "Chaise",
      variantes: Array.from({ length: 20 }, () => ({ couleur: "a".repeat(8000) })),
    });
    expect(JSON.stringify(large).length).toBeLessThan(65_000);
  });
  it("persiste v2 et relit v1, sans exposer le bloc interne", () => {
    const visible = publicConversationSource(project(), policy);
    if (visible === null) throw new Error("source attendue");
    const block = conversationSourcesBlock([visible]);
    expect(block.contractVersion).toBe(2);
    const flat = { ...visible, fields: visible.fields.filter((entry) => entry.key === "nom") };
    expect(conversationSourcesBlock([flat]).contractVersion).toBe(1);
    const blocks = parseMessageBlocks(
      JSON.parse(JSON.stringify([block, conversationSourcesBlock([flat])])),
    );
    const dto = conversationSourcePayload(blocks, org);
    expect(dto.blocks).toEqual([]);
    expect(dto.sources).toHaveLength(2);
    expect(dto.sources?.[1]).toEqual(flat);
    expect(JSON.stringify(dto.sources?.[0])).toContain("/api/chat/source-resource?");
    expect(JSON.stringify(dto.sources?.[0])).not.toContain("onir-resource-v2:");
    expect(parseConversationSources([visible], 1)).toEqual([flat]);
    expect(parseMessageBlocks([{ ...block, contractVersion: 99 }])).toEqual([]);
  });
  it("refuse les objets dans les champs scalaires et les formes de collection invalides", () => {
    const source = project();
    const raw = {
      ...source,
      fields: [
        { key: "x", label: "x", type: "text", value: { modelKey: "x", label: "x", fields: [] } },
        { key: "y", label: "y", type: "tableau_de_fiches", value: ["x"] },
        { key: "z", label: "z", type: "fiche", value: ["x"] },
      ],
    };
    expect(parseConversationSources([raw])).toEqual([]);
  });
  it("préserve le contexte textuel long d'un modèle non migré sans élargir son DTO", () => {
    const legacy: ChatbotDataSource = {
      enabled: true,
      mode: "all",
      ficheIds: [],
      publicFields: ["nom"],
    };
    const text = "a".repeat(9000);
    const source = project(legacy, { nom: text });
    expect(source.fields[0]?.value).toBe(text);
    expect(publicConversationSource(source, legacy)).toBe(null);
  });
  it("signe la ligne originale même si une ligne vide est omise de la projection", () => {
    const pdf = `orgs/${org}/fiche-resources/33333333-3333-3333-3333-333333333333.pdf`;
    const visible = publicConversationSource(
      project(policy, {
        variantes: [{}, { couleur: "bleu", interne: pdf }],
      }),
      policy,
    );
    if (visible === null) throw new Error("source attendue");
    const rows = visible.fields.find((field) => field.key === "variantes")?.value;
    if (!Array.isArray(rows) || !isSourceObject(rows[0])) throw new Error("ligne attendue");
    const value = rows[0].fields.find((field) => field.key === "interne")?.value;
    expect(typeof value).toBe("string");
    expect(parseStoredSourceResource(String(value))?.locator).toBe("variantes[1].interne");
    const dto = conversationSourcePayload([conversationSourcesBlock([visible])], org);
    const row = dto.sources?.[0]?.fields.find((field) => field.key === "variantes")?.value;
    if (!Array.isArray(row) || !isSourceObject(row[0])) throw new Error("ligne DTO attendue");
    const file = row[0].fields.find((field) => field.key === "interne");
    expect(file?.mime).toBe("application/pdf");
    const url = new URL(String(file?.value), "https://example.test");
    expect(url.searchParams.get("fieldKey")).toBe("variantes.interne");
    expect(url.searchParams.get("locator")).toBe("variantes[1].interne");
    expect(JSON.stringify(dto)).not.toContain(pdf);
  });
  it("ne signe pas une référence interne imbriquée avec un jeton racine", () => {
    const raw = {
      id: "p",
      modelKey: "produits",
      label: "P",
      fields: [
        {
          key: "details",
          label: "D",
          type: "fiche",
          value: {
            modelKey: "details",
            label: "D",
            fields: [
              {
                key: "photo",
                label: "P",
                type: "image",
                value: `onir-resource:${link}:${"a".repeat(64)}`,
              },
            ],
          },
        },
      ],
    };
    const blocks = parseMessageBlocks([
      { type: "conversation_sources", contractVersion: 2, sources: [raw] },
    ]);
    expect(conversationSourcePayload(blocks, org).sources).toBeUndefined();
  });
});
