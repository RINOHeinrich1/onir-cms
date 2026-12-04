import { describe, expect, it, vi } from "vitest";
import type { AiClient } from "@/application/ports/ai-client";
import {
  buildFicheIndexCatalog,
  MAX_INDEX_CANDIDATES,
  selectFicheIdsByIndex,
} from "@/application/use-cases/fiches/retrieval/select-fiches-by-index";
import type { FicheIndexCandidate } from "@/domain/fiche-retrieval";

const fields = [
  { name: "titre", label: "Titre" },
  { name: "categorie", label: "Catégorie" },
];

function candidate(id: string, titre: string, categorie = "Général"): FicheIndexCandidate {
  return { id, values: { titre: [titre], categorie: [categorie] } };
}

function aiReturning(value: string): AiClient {
  return { complete: async () => value };
}

describe("sélection de fiches par index", () => {
  it("sélectionne des identifiants stables avec plusieurs champs d'index", async () => {
    const seen: string[] = [];
    const ai: AiClient = {
      complete: async (input) => {
        seen.push(input.messages.map((message) => message.content).join("\n"));
        return JSON.stringify({ ficheIds: ["fiche-43", "inconnue", "fiche-43"] });
      },
    };
    const ids = await selectFicheIdsByIndex(
      { ai },
      {
        question: "Quels sont les horaires ?",
        candidates: [
          candidate("fiche-42", "Tarifs", "Commercial"),
          candidate("fiche-43", "Horaires", "Support"),
        ],
        fields,
      },
    );
    expect(ids).toEqual(["fiche-43"]);
    expect(seen[0]).toContain("[fiche-42] Titre: Tarifs | Catégorie: Commercial");
    expect(seen[0]).not.toContain("contenu complet");
  });

  it("retourne [] sans casser : JSON invalide, panne IA ou entrée vide", async () => {
    const input = {
      question: "Bonjour",
      candidates: [candidate("fiche-1", "Accueil")],
      fields,
    };
    expect(await selectFicheIdsByIndex({ ai: aiReturning("pas du json") }, input)).toEqual([]);
    expect(
      await selectFicheIdsByIndex(
        {
          ai: {
            complete: async () => {
              throw new Error("panne");
            },
          },
        },
        input,
      ),
    ).toEqual([]);
    const ok = { complete: vi.fn(async () => '{"ficheIds":[]}') };
    expect(await selectFicheIdsByIndex({ ai: ok }, { ...input, candidates: [] })).toEqual([]);
    expect(await selectFicheIdsByIndex({ ai: ok }, { ...input, question: "  " })).toEqual([]);
    expect(ok.complete).not.toHaveBeenCalled();
  });

  it("plafonne les candidats et les résultats", async () => {
    const seen: string[] = [];
    const ai: AiClient = {
      complete: async (input) => {
        seen.push(input.messages.map((message) => message.content).join("\n"));
        return JSON.stringify({
          ficheIds: Array.from({ length: 10 }, (_, index) => `fiche-${index}`),
        });
      },
    };
    const many = Array.from({ length: MAX_INDEX_CANDIDATES + 5 }, (_, index) =>
      candidate(`fiche-${index}`, `Titre ${index}`),
    );
    const ids = await selectFicheIdsByIndex(
      { ai },
      { question: "Tout", candidates: many, fields, maxResults: 3 },
    );
    expect(ids).toHaveLength(3);
    expect(seen[0]).not.toContain(`fiche-${MAX_INDEX_CANDIDATES + 4}`);
  });

  it("construit un catalogue sans contenu complet", () => {
    expect(
      buildFicheIndexCatalog(
        [candidate("f1", "Contact", "Support")],
        [{ name: "titre", label: "Titre" }],
      ),
    ).toBe("[f1] Titre: Contact");
  });
  it("présente une fiche pertinente située après les 40 premières", async () => {
    const seen: string[] = [];
    const ai: AiClient = {
      complete: async (input) => {
        seen.push(input.messages[0]?.content ?? "");
        return '{"ficheIds":["contact"]}';
      },
    };
    const many = Array.from({ length: 60 }, (_, index) => candidate(`old-${index}`, "Tarifs"));
    expect(
      await selectFicheIdsByIndex(
        { ai },
        {
          question: "Contacts ONIR-CMS ?",
          fields,
          candidates: [...many, candidate("contact", "Contacts ONIR-CMS")],
        },
      ),
    ).toEqual(["contact"]);
    expect(seen[0]).toContain("[contact]");
    expect(seen[0]).not.toContain("[old-59]");
  });
});

it("n’expose ni ne sélectionne les candidats sans valeurs indexées", async () => {
  const empty = { id: "vide", values: { titre: [" "] } };
  const complete = vi.fn(async () => '{"ficheIds":["vide","utile"]}');
  expect(buildFicheIndexCatalog([empty], fields)).toBe("");
  expect(
    await selectFicheIdsByIndex(
      { ai: { complete } },
      {
        question: "Contact",
        fields,
        candidates: [empty],
      },
    ),
  ).toEqual([]);
  expect(complete).not.toHaveBeenCalled();
  expect(
    await selectFicheIdsByIndex(
      { ai: { complete } },
      {
        question: "Contact",
        fields,
        candidates: [empty, candidate("utile", "Contact")],
      },
    ),
  ).toEqual(["utile"]);
});
