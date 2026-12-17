import { describe, expect, it } from "vitest";
import { buildClassificationPrompt } from "@/application/use-cases/classification/manage-classification";
import {
  classificationObservation,
  normalizeClassificationLabel,
} from "@/domain/classification/classification";

describe("classification Search V4", () => {
  it("normalise les libellés de classe", () => {
    expect(normalizeClassificationLabel(" Smartphone ")).toBe("smartphone");
    expect(normalizeClassificationLabel("Téléphone intelligent")).toBe("telephone-intelligent");
  });

  it("fournit tout le catalogue de classes dans le prompt", () => {
    const prompt = buildClassificationPrompt(
      [
        {
          id: "c1",
          organizationId: "o1",
          canonicalKey: "smartphone",
          label: "smartphone",
          aliases: ["telephone"],
          description: "Téléphone intelligent",
          status: "active",
          mergedIntoId: null,
          version: 1,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
        {
          id: "c2",
          organizationId: "o1",
          canonicalKey: "tache",
          label: "tâche",
          aliases: ["tache"],
          description: "Action à réaliser",
          status: "active",
          mergedIntoId: null,
          version: 1,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
      { Nom: "iPhone 17 Pro" },
    );
    const parsed = JSON.parse(prompt) as {
      classes: { id: string }[];
      fiche: Record<string, unknown>;
    };
    expect(parsed.classes.map((entry) => entry.id)).toEqual(["c1", "c2"]);
    expect(parsed.fiche.Nom).toBe("iPhone 17 Pro");
  });

  it("observe uniquement les champs autorisés", () => {
    const observation = classificationObservation(
      [
        { name: "nom", label: "Nom", type: "text", required: true },
        { name: "secret", label: "Secret", type: "text", required: false },
      ],
      { nom: "iPhone", secret: "ne pas exposer" },
      (field) => field.name !== "secret",
    );
    expect(observation).toEqual({ Nom: "iPhone" });
  });
});
