import { describe, expect, it } from "vitest";
import { validateTemplateManifest } from "@/domain/entities/visual-template";
import { applySpecRepairCommand, prepareSpecRepairTask } from "@/domain/project-bundle/spec-repair";
import { buildProjectTemplateContext } from "@/domain/project-bundle/spec-template-context";
import { a2dmDraft, a2dmTemplateManifest } from "./helpers/project-a2dm";

function manifest() {
  const result = validateTemplateManifest(a2dmTemplateManifest("gallery-and-collect"));
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.value;
}

const templateContracts = [
  { key: "gallery", version: 1, provider: "fiche_model" as const },
  { key: "sessions", version: 1, provider: "business_view" as const },
];

function taskFor(causes: Parameters<typeof prepareSpecRepairTask>[0]["causes"]) {
  const draft = a2dmDraft({ statuses: "missing_default", galleryBinding: true });
  return prepareSpecRepairTask({
    candidate: draft,
    causes,
    surface: "page",
    templateContracts,
    templateContext: buildProjectTemplateContext(manifest()).ok
      ? (
          buildProjectTemplateContext(manifest()) as {
            ok: true;
            value: ReturnType<typeof buildProjectTemplateContext> extends {
              ok: true;
              value: infer V;
            }
              ? V
              : never;
          }
        ).value
      : null,
  });
}

describe("F4 · commandes de réparation ciblée", () => {
  it("corrige uniquement le marqueur de statut par défaut sans toucher au reste", () => {
    const draft = a2dmDraft({ statuses: "missing_default", galleryBinding: true });
    const task = prepareSpecRepairTask({
      candidate: draft,
      causes: [
        {
          code: "model_definition_invalid",
          path: "/models/0/statuses",
          ref: "formations",
          kind: "root",
          cause: "status_default_missing",
        },
      ],
      surface: "page",
      templateContracts,
      templateContext: null,
    });
    expect(task).toMatchObject({ kind: "replace_model_statuses", modelKey: "formations" });
    const applied = applySpecRepairCommand(
      {
        kind: "replace_model_statuses",
        modelKey: "formations",
        statuses: [
          { key: "draft", label: "Brouillon", color: "#a0aec0", isDefault: true },
          { key: "published", label: "Publié", color: "#2f855a" },
        ],
      },
      task!,
      draft,
    );
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.changedPaths).toEqual(["/models/0/statuses"]);
    expect(applied.lockedPaths).toEqual(
      expect.arrayContaining(["/project", "/models/*/fields", "/models/*/ownershipPolicy"]),
    );
    const before = JSON.stringify(draft);
    const after = JSON.stringify(applied.draft);
    expect(after).not.toBe(before);
    const model = (applied.draft.models as Record<string, unknown>[])[0]!;
    expect(model.statuses).toEqual([
      { key: "draft", label: "Brouillon", color: "#a0aec0", isDefault: true },
      { key: "published", label: "Publié", color: "#2f855a" },
    ]);
    expect(JSON.stringify(draft)).toBe(before); // copie : original intact
    expect((applied.draft.project as Record<string, unknown>).label).toBe(draft.project.label);
    expect(applied.draft.ficheBindings).toEqual(draft.ficheBindings);
  });

  it("refuse toute modification non sollicitée (libellé, ordre, autre modèle, accès)", () => {
    const draft = a2dmDraft({ statuses: "missing_default", galleryBinding: true });
    const task = prepareSpecRepairTask({
      candidate: draft,
      causes: [
        {
          code: "model_definition_invalid",
          path: "/models/0/statuses",
          ref: "formations",
          kind: "root",
          cause: "status_default_missing",
        },
      ],
      surface: "page",
      templateContracts,
      templateContext: null,
    })!;
    for (const command of [
      {
        kind: "replace_model_statuses",
        modelKey: "formations",
        statuses: [
          { key: "draft", label: "Libellé changé", color: "#a0aec0", isDefault: true },
          { key: "published", label: "Publié", color: "#2f855a" },
        ],
      },
      {
        kind: "replace_model_statuses",
        modelKey: "formations",
        statuses: [
          { key: "published", label: "Publié", color: "#2f855a", isDefault: true },
          { key: "draft", label: "Brouillon", color: "#a0aec0" },
        ],
      },
      {
        kind: "replace_model_statuses",
        modelKey: "formations",
        statuses: [
          { key: "draft", label: "Brouillon", color: "#a0aec0", isDefault: true },
          { key: "published", label: "Publié", color: "#2f855a" },
        ],
        project: { label: "piraté" },
      },
      {
        kind: "replace_model_statuses",
        modelKey: "sessions",
        statuses: [{ key: "draft", label: "Brouillon", isDefault: true }],
      },
      { kind: "replace_access_policy", policy: "anonymous" },
      {
        kind: "replace_model_statuses",
        modelKey: "formations",
        statuses: [
          { key: "draft", label: "Brouillon", isDefault: true },
          { key: "draft", label: "Doublon", isDefault: true },
        ],
      },
      {
        kind: "replace_model_statuses",
        modelKey: "formations",
        statuses: [{ key: "__proto__", label: "Dangereux", isDefault: true }],
      },
    ]) {
      const result = applySpecRepairCommand(command, task, draft);
      expect(result.ok).toBe(false);
    }
  });

  it("ajoute uniquement la liaison galerie manquante et refuse les doublons/hors cible", () => {
    const draft = a2dmDraft({ statuses: "valid", galleryBinding: false });
    const context = buildProjectTemplateContext(manifest());
    const task = prepareSpecRepairTask({
      candidate: draft,
      causes: [
        {
          code: "mandatory_contract_unbound",
          path: "/coverage/mandatoryContracts/gallery",
          kind: "root",
          cause: "mandatory_contract_unbound",
        },
      ],
      surface: "page",
      templateContracts,
      templateContext: context.ok ? context.value : null,
    });
    expect(task).toMatchObject({ kind: "add_fiche_binding", surface: "page" });
    const binding = {
      contractKey: "gallery",
      surface: "page",
      modelKey: "formations",
      mapping: {
        collection: "items",
        item: {
          title: { kind: "field", field: "titre" },
          summary: { kind: "field", field: "resume" },
        },
      },
      conditions: [],
      maxRows: 50,
    };
    const applied = applySpecRepairCommand({ kind: "add_fiche_binding", binding }, task!, draft);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.draft.ficheBindings).toEqual([binding]);
    expect(applied.draft.models).toEqual(draft.models);
    // Doublon refusé.
    const duplicate = applySpecRepairCommand(
      { kind: "add_fiche_binding", binding },
      task!,
      applied.draft,
    );
    expect(duplicate.ok).toBe(false);
    // Mapping vers un champ inexistant refusé.
    const badMapping = applySpecRepairCommand(
      {
        kind: "add_fiche_binding",
        binding: {
          ...binding,
          mapping: { collection: "items", item: { title: { kind: "field", field: "inconnu" } } },
        },
      },
      task!,
      draft,
    );
    expect(badMapping.ok).toBe(false);
    // Modification d'un modèle dans la même commande refusée.
    const extra = applySpecRepairCommand(
      { kind: "add_fiche_binding", binding, models: [] },
      task!,
      draft,
    );
    expect(extra.ok).toBe(false);
    // Cible contractuelle différente refusée.
    expect(
      applySpecRepairCommand(
        { kind: "add_fiche_binding", binding: { ...binding, contractKey: "sessions" } },
        task!,
        draft,
      ).ok,
    ).toBe(false);
  });
});
