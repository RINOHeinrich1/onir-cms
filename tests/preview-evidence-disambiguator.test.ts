import { describe, expect, it } from "vitest";
import type { AiClient } from "@/application/ports/ai-client";
import { disambiguatePreviewEvidence } from "@/application/use-cases/preview-evidence/disambiguate-preview-evidence";

const candidate = {
  path: "main > button",
  tag: "button",
  id: "community",
  text: "Communauté",
  attributes: {},
  styles: {},
  parentPath: "main",
  score: 30,
  reasons: ["texte exact"],
};

function client(response: unknown): AiClient {
  return {
    complete: async () => JSON.stringify(response),
  } as AiClient;
}

describe("désambiguïsation des preuves DOM", () => {
  it("accepte un candidat présent dans la liste", async () => {
    const result = await disambiguatePreviewEvidence(
      client({ candidatePath: candidate.path, reason: "correspond" }),
      {
        goal: "bouton communauté",
        candidates: [candidate],
      },
    );
    expect(result.candidatePath).toBe(candidate.path);
  });

  it("refuse un chemin absent de la liste", async () => {
    const result = await disambiguatePreviewEvidence(
      client({ candidatePath: "main > autre", reason: "inventé" }),
      {
        goal: "bouton communauté",
        candidates: [candidate],
      },
    );
    expect(result.candidatePath).toBeNull();
  });

  it("refuse une réponse sans candidat", async () => {
    const result = await disambiguatePreviewEvidence(
      client({ candidatePath: null, reason: "aucun" }),
      {
        goal: "bouton communauté",
        candidates: [candidate],
      },
    );
    expect(result.candidatePath).toBeNull();
  });
});
