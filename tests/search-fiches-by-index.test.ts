import { describe, expect, it } from "vitest";
import { searchFicheIdsByIndex } from "@/application/use-cases/fiches/retrieval/search-fiches-by-index";

const candidates = [
  { id: "horaires", values: { titre: ["Horaires"], contenu: ["Ouvert de 8h à 18h"] } },
  { id: "tarifs", values: { titre: ["Tarifs"], contenu: ["Chambre à 120 €"] } },
];

describe("searchFicheIdsByIndex", () => {
  it("retrouve une fiche par un mot du titre", () => {
    expect(
      searchFicheIdsByIndex({
        question: "Quels sont les horaires ?",
        candidates,
        fields: [{ name: "titre" }, { name: "contenu" }],
      }),
    ).toEqual(["horaires"]);
  });

  it("retrouve une fiche par son contenu", () => {
    expect(
      searchFicheIdsByIndex({
        question: "combien coûte la chambre",
        candidates,
        fields: [{ name: "titre" }, { name: "contenu" }],
      }),
    ).toEqual(["tarifs"]);
  });

  it("retourne [] sans correspondance", () => {
    expect(
      searchFicheIdsByIndex({
        question: "piscine",
        candidates,
        fields: [{ name: "titre" }],
      }),
    ).toEqual([]);
  });
  it("classe les fiches récentes avant de tronquer les candidats", () => {
    const old = Array.from({ length: 60 }, (_, index) => ({
      id: `old-${index}`,
      values: { titre: ["Tarifs"] },
    }));
    expect(
      searchFicheIdsByIndex({
        question: "Contacts ONIR-CMS ?",
        fields: [{ name: "titre" }],
        maxCandidates: 40,
        candidates: [...old, { id: "contact", values: { titre: ["Contacts ONIR-CMS"] } }],
      }),
    ).toEqual(["contact"]);
  });
});
