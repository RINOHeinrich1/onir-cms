import { describe, expect, it } from "vitest";
import type { AiCompletionInput } from "@/application/ports/ai-client";
import { fixedAiClientFactory } from "@/application/ports/ai-client-factory";
import { decomposeMission } from "@/application/use-cases/visual-templates/agent-poc/decompose-mission";

const ADMIN = {
  id: "admin",
  role: "admin",
  organizationId: "org",
  isSuperAdmin: false,
} as const;

const valid = {
  schemaVersion: 1,
  reason: "Découper en lots vérifiables.",
  objectives: [
    {
      key: "global-theme",
      title: "Palette globale",
      goal: "Le thème global est bleu et blanc.",
      acceptanceCriteria: ["Le thème est appliqué."],
      evidence: [{ kind: "state", description: "Hash du thème." }],
      dependencies: [],
      constraints: ["Ne pas casser la lisibilité."],
    },
  ],
};

describe("décomposition de mission", () => {
  it("retourne une décomposition valide", async () => {
    let prompt = "";
    const result = await decomposeMission(
      {
        aiFactory: fixedAiClientFactory({
          async complete(input) {
            prompt = input.messages[0]?.content ?? "";
            return JSON.stringify(valid);
          },
        }),
      },
      ADMIN,
      { goal: "Refonte visuelle", constraints: ["Garder les contenus"] },
    );
    expect(result.objectives[0]?.key).toBe("global-theme");
    expect(prompt).toContain("Refonte visuelle");
    expect(prompt).toContain("one atomic plan");
  });

  it("transmet les skills, les capacités et les tokens à la décomposition", async () => {
    let prompt = "";
    let usage = 0;
    await decomposeMission(
      {
        aiFactory: fixedAiClientFactory({
          async complete(input: AiCompletionInput) {
            prompt = input.messages[0]?.content ?? "";
            await input.onUsage?.({
              promptTokens: 120,
              completionTokens: 30,
              totalTokens: 150,
            });
            return JSON.stringify(valid);
          },
        }),
      },
      ADMIN,
      {
        goal: "Ajouter une section équipe",
        constraints: [],
        analysisContext: {
          templateId: "puzzle",
          templateVersion: "1.1.0",
          contextHash: "ctx-1",
          schema: [
            {
              key: "blocks",
              label: "Blocs",
              description: "Blocs",
              type: "array",
              default: [],
            },
          ],
          values: { blocks: [] },
          capabilities: {
            sourceHash: "ctx-1",
            collections: [
              {
                param: "blocks",
                label: "Blocs",
                itemKey: "id",
                itemLabel: null,
                itemKind: "kind",
                fields: ["kind", "title"],
              },
            ],
            references: [],
            insertion: [
              {
                parentKind: "page",
                childCollection: "blocks",
                allowedKinds: ["team"],
                slot: "main",
              },
            ],
            blockKinds: [],
            actionKinds: [],
          },
          skills: [
            {
              id: "puzzle-page-compose",
              version: "1.0.0",
              title: "Composer une page",
              description: "Ajouter des blocs.",
              priority: 80,
              always: false,
              intents: [],
              instructions: [],
              operations: { allowed: ["insertChild"], constraints: [] },
              examples: [],
            },
          ],
        },
        onUsage: (entry) => {
          usage += entry.totalTokens;
        },
      },
    );
    expect(prompt).toContain("puzzle-page-compose");
    expect(prompt).toContain("insertChild");
    expect(prompt).toContain("Composer une page");
    expect(prompt).toContain("ctx-1");
    expect(usage).toBe(150);
  });

  it("refuse une décomposition non conforme au contrat", async () => {
    await expect(
      decomposeMission(
        {
          aiFactory: fixedAiClientFactory({
            complete: async () =>
              JSON.stringify({
                ...valid,
                objectives: [{ ...valid.objectives[0], acceptanceCriteria: [] }],
              }),
          }),
        },
        ADMIN,
        { goal: "Refonte visuelle", constraints: [] },
      ),
    ).rejects.toThrow();
  });
});
