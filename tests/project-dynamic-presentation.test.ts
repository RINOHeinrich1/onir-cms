import { describe, expect, it } from "vitest";
import { validateTemplateManifest } from "@/domain/entities/visual-template";
import {
  adaptPresentation,
  alignGeneratedBinding,
  checkDynamicCoverage,
  rootCollections,
} from "@/domain/project-bundle/dynamic-presentation";
import type { ProjectSpecGenerationResult } from "@/domain/project-bundle/spec-generation";
import { applySpecRepairCommand, prepareSpecRepairTask } from "@/domain/project-bundle/spec-repair";
import { buildProjectTemplateContext } from "@/domain/project-bundle/spec-template-context";
import { a2dmDraft, a2dmGalleryContract, a2dmTemplateManifest } from "./helpers/project-a2dm";

function fixture() {
  const parsed = validateTemplateManifest(a2dmTemplateManifest("gallery-and-collect"));
  if (!parsed.ok) throw new Error("manifeste de test");
  const manifest = parsed.value;
  const draft = a2dmDraft({ galleryBinding: true, collectModel: true });
  const b = draft.ficheBindings[0];
  if (!b) throw new Error("liaison absente");
  const binding = {
    mode: "fiche_model",
    surface: "page" as const,
    contractKey: "gallery",
    templateRef: "template-main",
    modelRef: b.modelKey,
    mapping: { ...b.mapping, collection: "formations" },
    conditions: b.conditions,
    maxRows: b.maxRows,
  };
  const selectedTemplate = {
    key: manifest.id,
    version: manifest.version,
    publisherId: manifest.publisher.id,
    manifestSha256: "exact",
  };
  const saved = {
    selectedTemplate,
    status: "spec_valid",
    specValid: true,
    coverage: {
      complete: true,
      blocking: [],
      mandatoryContracts: manifest.dataContracts.map((c) => ({ ...c, bound: true })),
    },
    bundle: {
      spec: {
        dependencies: {
          templates: [{ ...selectedTemplate, ref: "template-main" }],
          models: draft.models,
        },
        bindings: [
          {
            mode: "business_view",
            contractKey: "sessions",
            surface: "page",
            templateRef: "template-main",
          },
          binding,
        ],
        project: {
          channels: {
            page: { enabled: true, params: { title: "A2DM" } },
            widget: { enabled: false },
          },
          config: { fiches: ["demandes"] },
        },
      },
    },
  } as unknown as ProjectSpecGenerationResult;
  return { manifest, binding, draft, saved, selectedTemplate };
}

describe("ADR-0206 — présentation dynamique", () => {
  it("conserve formations, déduit items sans modifier la source, ne touche pas les autres liaisons", () => {
    const { manifest, binding, saved, selectedTemplate } = fixture();
    const next = adaptPresentation(saved, manifest, selectedTemplate, undefined);
    expect(next?.spec.bindings[1]).toEqual({
      ...binding,
      mapping: { ...binding.mapping, collection: "items" },
    });
    expect(binding.mapping.collection).toBe("formations");
    expect(next?.spec.bindings[0]).toBe(saved.bundle?.spec.bindings[0]);
    expect(next?.spec.project.config.fiches).toEqual(["demandes"]);
    expect(next?.spec.project.channels.page.params).toEqual({ title: "A2DM" });
  });
  it("ne suppose ni items ni le premier tableau et respecte les fournisseurs", () => {
    const { manifest, binding } = fixture();
    const gallery = a2dmGalleryContract();
    const list = gallery.schema.properties.items;
    const renamed = {
      ...gallery,
      schema: { ...gallery.schema, properties: { courses: list }, required: ["courses"] },
    };
    expect(rootCollections(renamed)).toEqual(["courses"]);
    expect(
      alignGeneratedBinding(binding, { ...manifest, dataContracts: [renamed] }).mapping,
    ).toMatchObject({ collection: "courses" });
    const many = {
      ...gallery,
      schema: { ...gallery.schema, properties: { items: list, courses: list } },
    };
    expect(alignGeneratedBinding(binding, { ...manifest, dataContracts: [many] })).toBe(binding);
    expect(rootCollections({ ...gallery, provider: "business_view" })).toEqual([]);
  });
  it("un changement compatible garde les modèles et la collecte, un autre contrat est refusé", () => {
    const { manifest, saved, selectedTemplate } = fixture();
    const other = { ...manifest, id: "alternative" };
    const target = { ...selectedTemplate, key: other.id, manifestSha256: "new" };
    const next = adaptPresentation(saved, other, target, undefined);
    expect(next?.spec.dependencies.models).toBe(saved.bundle?.spec.dependencies.models);
    expect(next?.spec.project.config).toBe(saved.bundle?.spec.project.config);
    expect(next?.spec.dependencies.templates[0]?.key).toBe(other.id);
    expect(adaptPresentation(saved, { ...other, dataContracts: [] }, target, undefined)).toBeNull();
    expect(
      adaptPresentation(
        saved,
        manifest,
        { ...selectedTemplate, manifestSha256: "stale" },
        undefined,
      ),
    ).toBeNull();
  });
  it("deux diagnostics natifs pour une galerie après une vue donnent une seule cible de correction", () => {
    const { saved } = fixture();
    if (!saved.bundle) throw new Error();
    const coverage = checkDynamicCoverage(
      saved.coverage,
      saved.bundle,
      ["binding_fiche_compile_failed", "binding_fiche_mapping_invalid"].map((code) => ({
        code,
        path: "/spec/bindings/1",
      })),
    );
    expect(coverage.complete).toBe(false);
    expect(coverage.blocking).toEqual([
      { code: "binding_fiche_mapping_invalid", path: "/ficheBindings/0/mapping", blocking: true },
    ]);
    expect(coverage.mandatoryContracts.find((c) => c.key === "gallery")?.bound).toBe(false);
  });
  it("seul le mapping est réparable, la destination et les filtres restent verrouillés", () => {
    const { manifest, draft, binding } = fixture();
    const ctx = buildProjectTemplateContext(manifest);
    if (!ctx.ok) throw new Error();
    const task = prepareSpecRepairTask({
      candidate: draft,
      causes: [
        { code: "binding_fiche_mapping_invalid", path: "/ficheBindings/0/mapping", kind: "root" },
      ],
      surface: "page",
      templateContracts: [{ key: "gallery", provider: "fiche_model", version: 1 }],
      templateContext: ctx.value,
    });
    if (!task || task.kind !== "replace_fiche_mapping") throw new Error("aucune réparation");
    const command = { kind: task.kind, mapping: { ...binding.mapping, collection: "items" } };
    expect(applySpecRepairCommand({ ...command, modelKey: "demandes" }, task, draft).ok).toBe(
      false,
    );
    expect(applySpecRepairCommand({ ...command, conditions: [] }, task, draft).ok).toBe(false);
    const applied = applySpecRepairCommand(command, task, draft);
    expect(applied.ok).toBe(true);
    if (applied.ok) expect(applied.draft).toEqual(draft);
  });
});

import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import { compileFicheMapping, projectFicheMapping } from "@/domain/template-fiche-mapping";

it("A2DM : l'ancien mapping échoue, la galerie projette seulement les champs choisis", async () => {
  const { manifest, binding } = fixture();
  const root: FicheCollecte = {
    id: "22222222-2222-4222-8222-222222222222",
    organizationId: "11111111-1111-4111-8111-111111111111",
    key: "formations",
    label: "Formation",
    description: "",
    intent: "",
    instructions: "",
    renderTemplate: "",
    statuses: [],
    version: 1,
    createdBy: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    fields: [
      { name: "titre", label: "Titre", type: "text", required: true },
      { name: "resume", label: "Résumé", type: "text", required: true },
      {
        name: "niveau",
        label: "Niveau",
        type: "select",
        required: false,
        options: ["debutant", "avance"],
      },
    ],
  };
  const compile = (mapping: unknown) =>
    compileFicheMapping({
      contract: a2dmGalleryContract(),
      root,
      models: [root],
      modelVersion: 1,
      mapping,
      maxRows: 50,
    });
  expect(() => compile(binding.mapping)).toThrow();
  const corrected = alignGeneratedBinding(binding, manifest);
  const projected = await projectFicheMapping(compile(corrected.mapping), [
    {
      id: "formation-1",
      organizationId: root.organizationId,
      modelId: root.id,
      createdAt: root.createdAt,
      definition: { ...root, systemPrompt: "" },
      data: {
        titre: "Comptabilité",
        resume: "Initiation",
        niveau: "debutant",
        prive: "non publié",
      },
    },
  ]);
  expect(projected.data).toEqual({
    items: [{ title: "Comptabilité", summary: "Initiation", level: "debutant" }],
  });
  expect(() => compile({ collection: "items", item: {} })).toThrow();
});
