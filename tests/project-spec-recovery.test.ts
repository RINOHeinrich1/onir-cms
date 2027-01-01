import { describe, expect, it } from "vitest";
import {
  boundedRepairExcerpt,
  defaultDiagnostic,
  specRepairPromptContext,
} from "@/domain/project-ai-repair";
import {
  chooseBetterCandidate,
  createWorkspaceCandidate,
  PROJECT_SPEC_WORKSPACE_MAX_BYTES,
  restoreWorkspaceState,
  retainCandidateOnIncomplete,
  workspaceState,
} from "@/domain/project-bundle/spec-workspace";

function draftWith(input: {
  longGuardrail?: string;
  binding?: boolean;
  statusesDefault?: boolean;
  extraModel?: string;
}) {
  const guardrails = Array.from({ length: 60 }, (_, index) =>
    index === 59
      ? `GARDE-FIN-${"Z".repeat(420)}-MARQUEUR-${input.longGuardrail ?? "ok"}`
      : `Garde ${index} ${"x".repeat(420)}`,
  );
  return {
    metadata: { name: "Formation", description: "Formation professionnelle", language: "fr" },
    project: {
      label: "Centre de formation",
      mission: "hybrid",
      behaviorMode: "guided",
      collectionMode: "ai",
      systemPrompt: "Réponds de manière synthétique et conforme.",
      simple: {
        role: "Assistant",
        objective: "Répondre aux demandes",
        language: { mode: "auto" },
        tone: "neutre",
        guardrails,
        extraInstructions: "",
      },
      replyMaxTokens: 400,
      fallback: { enabled: true, intro: "Bonjour", questions: [], showCollectionForm: true },
      privacy: null,
      templateParams: {},
    },
    models: [
      {
        key: "formations",
        label: "Formation",
        description: "Catalogue des formations",
        intent: "Présenter les formations",
        fields: [{ name: "titre", label: "Titre", type: "text", required: true }],
        statuses: [
          {
            key: "draft",
            label: "Brouillon",
            color: "#a0aec0",
            ...(input.statusesDefault === false ? {} : { isDefault: true }),
          },
          { key: "published", label: "Publié", color: "#2f855a" },
        ],
        renderTemplate: "{{titre}}",
        instructions: "Rédiger des descriptions factuelles.",
        ownershipPolicy: "shared",
        role: null,
      },
      ...(input.extraModel === undefined
        ? []
        : [
            {
              key: input.extraModel,
              label: "Session",
              description: "Sessions",
              intent: "Présenter les sessions",
              fields: [{ name: "date_debut", label: "Début", type: "date", required: true }],
              statuses: [],
              renderTemplate: "{{date_debut}}",
              instructions: "Dates factuelles.",
              ownershipPolicy: "shared",
              role: null,
            },
          ]),
    ],
    sources: [
      {
        modelKey: "formations",
        enabled: true,
        mode: "all",
        fieldUsage: { titre: "context" },
        recordRefs: [],
      },
    ],
    views: [],
    ficheBindings:
      input.binding === false
        ? []
        : [
            {
              contractKey: "gallery",
              surface: "page",
              modelKey: "formations",
              mapping: { collection: "items", item: { title: { kind: "field", field: "titre" } } },
            },
          ],
  };
}

describe("F3/F5 · brouillon de travail privé et classement", () => {
  it("conserve le champ situé après 12000 caractères pour le correcteur et la fusion", () => {
    const long = draftWith({ longGuardrail: "APRES-12000", statusesDefault: false });
    const json = JSON.stringify(long);
    expect(json.length).toBeGreaterThan(20_000);
    const tail = json.indexOf('"sources"');
    expect(tail).toBeGreaterThan(12_000);
    const candidate = createWorkspaceCandidate({
      draft: long,
      causes: [
        {
          code: "model_definition_invalid",
          path: "/models/0/statuses",
          cause: "status_default_missing",
          kind: "root",
        },
      ],
      stagesPassed: 1,
    });
    expect(candidate).not.toBeNull();
    if (candidate === null) return;
    expect(candidate.bytes).toBeGreaterThan(12_000);
    const context = specRepairPromptContext({
      candidate: candidate.value,
      errors: [],
      diagnostic: defaultDiagnostic("generation_draft", []),
    });
    const text = JSON.stringify(context);
    expect(text).toContain("APRES-12000");
    expect(text).toContain("GARDE-FIN-");
    expect(text).toContain('"ficheBindings"');
    expect(text.length).toBeGreaterThan(12_000);
    // boundedRepairExcerpt reste réservé à la présentation expurgée.
    expect(boundedRepairExcerpt(candidate.value, 12_000)?.length).toBe(12_001);
  });

  it("un JSON incomplet ne remplace jamais le candidat courant", () => {
    const candidate = createWorkspaceCandidate({ draft: draftWith({}) });
    expect(retainCandidateOnIncomplete(candidate, null)).toBe(candidate);
    const malformed = createWorkspaceCandidate({ draft: "texte libre non structuré" });
    expect(malformed).toBeNull();
    expect(retainCandidateOnIncomplete(candidate, malformed)).toBe(candidate);
    expect(chooseBetterCandidate(candidate, malformed)).toBe(candidate);
  });

  it("refuse explicitement secrets et tailles non bornées", () => {
    const secret = draftWith({});
    secret.project.systemPrompt = "Bearer abcdefghijklmnopqrstuvwxyz0123456789";
    expect(createWorkspaceCandidate({ draft: secret })).toBeNull();
    const huge = draftWith({ longGuardrail: "x".repeat(300_000) });
    expect(JSON.stringify(huge).length).toBeGreaterThan(PROJECT_SPEC_WORKSPACE_MAX_BYTES);
    expect(createWorkspaceCandidate({ draft: huge })).toBeNull();
  });

  it("classe sur codes et références stables, sans régression ni malformé gagnant", () => {
    const broken = createWorkspaceCandidate({
      draft: draftWith({ statusesDefault: false, binding: false }),
      causes: [
        {
          code: "model_definition_invalid",
          path: "/models/0/statuses",
          ref: "formations",
          kind: "root",
          cause: "status_default_missing",
        },
        {
          code: "mandatory_contract_unbound",
          path: "/coverage/mandatoryContracts/gallery",
          kind: "root",
          cause: "mandatory_contract_unbound",
        },
      ],
      stagesPassed: 1,
    })!;
    const statusFixed = createWorkspaceCandidate({
      draft: draftWith({ statusesDefault: true, binding: false }),
      causes: [
        {
          code: "mandatory_contract_unbound",
          path: "/coverage/mandatoryContracts/gallery",
          kind: "root",
          cause: "mandatory_contract_unbound",
        },
      ],
      stagesPassed: 3,
    })!;
    expect(chooseBetterCandidate(broken, statusFixed)).toBe(statusFixed);
    const regressed = createWorkspaceCandidate({
      draft: draftWith({ statusesDefault: false, binding: true }),
      causes: [
        {
          code: "model_definition_invalid",
          path: "/models/0/statuses",
          ref: "formations",
          kind: "root",
          cause: "status_default_missing",
        },
      ],
      stagesPassed: 2,
    })!;
    // Même nombre de causes mais régression sur la cause réparée : on garde l'ancien.
    expect(chooseBetterCandidate(statusFixed, regressed)).toBe(statusFixed);
    const fixed = createWorkspaceCandidate({
      draft: draftWith({ statusesDefault: true, binding: true }),
      causes: [],
      stagesPassed: 4,
    })!;
    expect(chooseBetterCandidate(statusFixed, fixed)).toBe(fixed);
    // À niveau égal, une régression d'un composant précédemment valide est refusée.
    const regressedComponent = createWorkspaceCandidate({
      draft: draftWith({ statusesDefault: true, binding: true }),
      causes: [],
      stagesPassed: 4,
      protectedDecisionsOk: true,
    })!;
    expect(chooseBetterCandidate(fixed, regressedComponent)).toBe(fixed);
    const protectedBroken = createWorkspaceCandidate({
      draft: draftWith({ statusesDefault: true, binding: true }),
      causes: [],
      stagesPassed: 5,
      protectedDecisionsOk: false,
    })!;
    expect(chooseBetterCandidate(fixed, protectedBroken)).toBe(fixed);
  });

  it("restaure un état persisté en revalidant sa forme", () => {
    const candidate = createWorkspaceCandidate({
      draft: draftWith({ statusesDefault: false }),
      causes: [
        {
          code: "model_definition_invalid",
          path: "/models/0/statuses",
          cause: "status_default_missing",
          kind: "root",
        },
      ],
      stagesPassed: 1,
    })!;
    const stored = workspaceState({ candidate });
    const restored = restoreWorkspaceState(JSON.parse(JSON.stringify(stored)));
    expect(restored?.candidate?.fingerprint).toBe(candidate.fingerprint);
    expect(restored?.candidate?.value).toEqual(candidate.value);
    expect(restoreWorkspaceState({ version: 99 })).toBeNull();
    expect(
      restoreWorkspaceState({ version: 1, candidate: { value: { unknown: true } } }),
    ).toBeNull();
  });
});
