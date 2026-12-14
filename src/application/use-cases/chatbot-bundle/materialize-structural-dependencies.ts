import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { ConflictError, ValidationError } from "@/application/errors";
import type {
  BundleStructuralWriter,
  PreparedTemplateFile,
} from "@/application/ports/chatbot-bundle-structural-writer";
import { type FicheCollecteInput, validateFicheCollecte } from "@/domain/entities/fiche-collecte";
import type { ExportedFicheModel } from "@/domain/fiche-model-bundle";
import { canonicalBundleJson } from "./inspect-structural-dependencies";
import type { AutomationInspectionReaders } from "./inspect-webhooks-and-quotas";
import { composeChatbotImport, type PreviewInput } from "./preview-import";

type Model = { ref: string; definition: ExportedFicheModel };
type Version = {
  ref: string;
  modelRef: string;
  sourceVersion?: number;
  definition: FicheCollecteInput;
};
type Document = { dependencies: { models: Model[]; modelVersions: Version[] } };
export type StructuralImportMapping = {
  futureLinkId: string;
  models: Map<string, { id: string; key: string; version: number; action: "create" | "reuse" }>;
  versions: Map<string, { modelId: string; version: number }>;
  privacy: Map<string, string>;
  templates: Map<string, { templateId: string; versionId: string; version: string }>;
};

function definition(raw: FicheCollecteInput): FicheCollecteInput {
  const checked = validateFicheCollecte(raw);
  if (!checked.ok || checked.value.key !== raw.key) throw new ValidationError("Modèle invalide");
  // The native model writer consumes the native validated representation.
  return checked.value;
}

function orderedModels(models: Model[]): Model[] {
  const byKey = new Map(models.map((model) => [model.definition.key, model]));
  const pending = new Set<string>();
  const done = new Set<string>();
  const ordered: Model[] = [];
  function visit(model: Model): void {
    if (done.has(model.ref)) return;
    if (pending.has(model.ref)) throw new ValidationError("Cycle de modèles");
    pending.add(model.ref);
    for (const field of model.definition.fields) {
      if (field.type !== "fiche" && field.type !== "tableau_de_fiches") continue;
      const child = byKey.get(field.ficheKey ?? "");
      if (!child) throw new ValidationError("Sous-modèle absent");
      visit(child);
    }
    pending.delete(model.ref);
    done.add(model.ref);
    ordered.push(model);
  }
  for (const model of models) visit(model);
  return ordered;
}

/** B04.A. Rebuild B03 inside the caller's write transaction, not from a public
 * preview supplied by a client. The digest is a comparison only. The caller
 * must verify session/receipt and complete the graph before commit (B04.C).
 * Until then the only composition rolls back, including on success. */
export async function materializeStructuralDependencies(
  readers: AutomationInspectionReaders,
  writer: BundleStructuralWriter,
  actor: Actor,
  input: PreviewInput,
  expectedPlanHash: string,
  futureLinkId: string,
  now = Date.now(),
  composition?: Awaited<ReturnType<typeof composeChatbotImport>>,
  physicalTemplates: ReadonlyMap<string, readonly PreparedTemplateFile[]> = new Map(),
) {
  const org = organizationOf(actor);
  const composed = composition ?? (await composeChatbotImport(readers, actor, input, now));
  if (
    !("inspected" in composed) ||
    (composed.preview.status !== "ready" && composed.preview.status !== "secrets_required") ||
    composed.preview.planHash !== expectedPlanHash
  ) {
    throw new ConflictError("Plan d'importation non résolu ou modifié");
  }
  const inspected = composed.inspected;
  const records = inspected.assets.records;
  const functional = records.bindings.functional;
  const structural = functional.structural;
  if (structural.organizationId !== org || structural.actorId !== actor.id)
    throw new ConflictError("Contexte d'importation modifié");
  const document = composed.document as Document; // exact B01-validated, renamed document
  const deps = document.dependencies;
  const mapping: StructuralImportMapping = {
    futureLinkId,
    models: new Map(),
    versions: new Map(),
    privacy: new Map(),
    templates: new Map(),
  };
  const missing = (): never => {
    throw new ConflictError("Dépendance structurelle non résolue");
  };
  // Lock reused rows before writing any new dependency. No ACL, version or
  // other property of a reused dependency is ever modified by this operation.
  for (const target of [...structural.targets.models].sort((a, b) => a.id.localeCompare(b.id))) {
    await writer.lockModel(target.id);
    if (target.extendAcl) {
      if (!writer.extendModelAcl) throw new ConflictError("Extension ACL indisponible");
      assertCan(actor, "fiches_collecte:update");
      await writer.extendModelAcl(target.id, futureLinkId);
    }
    const model = deps.models.find((m) => m.ref === target.ref) ?? missing();
    mapping.models.set(target.ref, {
      id: target.id,
      key: model.definition.key,
      version: target.version,
      action: "reuse",
    });
  }
  for (const target of structural.targets.versions) {
    await writer.lockVersion(target.modelId, target.version);
    mapping.versions.set(target.ref, { modelId: target.modelId, version: target.version });
  }
  for (const target of [...structural.targets.templates].sort((a, b) =>
    a.versionId.localeCompare(b.versionId),
  )) {
    await writer.lockTemplate(target.templateId, target.versionId);
    mapping.templates.set(target.ref, {
      templateId: target.templateId,
      versionId: target.versionId,
      version: target.version,
    });
  }
  for (const plan of structural.plannedTemplates ?? []) {
    assertCan(actor, "visualtemplates:upload");
    const files = physicalTemplates.get(plan.ref);
    if (!writer.createPlannedTemplate || !files)
      throw new ConflictError("Template planifié non matérialisé");
    mapping.templates.set(plan.ref, await writer.createPlannedTemplate(plan, files));
  }
  for (const target of functional.privacyTargets) {
    if (target.id !== null) {
      await writer.lockPrivacy(target.id);
      mapping.privacy.set(target.ref, target.id);
    }
  }
  const historical: { modelId: string; version: number; input: FicheCollecteInput }[] = [];
  for (const model of orderedModels(deps.models)) {
    if (mapping.models.has(model.ref)) continue;
    if (
      !structural.decisions.some(
        (d) => d.kind === "model" && d.ref === model.ref && d.action === "create",
      )
    )
      missing();
    assertCan(actor, "fiches_collecte:create");
    assertCan(actor, "fiches_collecte:update");
    const scope = records.modelScopes.find((entry) => entry.ref === model.ref) ?? missing();
    const current = definition(model.definition);
    const versions = deps.modelVersions
      .filter((v) => v.modelRef === model.ref)
      .map((v, index) => ({ ...v, index, input: definition(v.definition) }))
      .sort(
        (a, b) =>
          (a.sourceVersion ?? Number.MAX_SAFE_INTEGER) -
            (b.sourceVersion ?? Number.MAX_SAFE_INTEGER) || a.index - b.index,
      );
    // If the last exported historical definition is also the current one,
    // map its ref to the current row; do not invent an identical extra version.
    // Otherwise preserve a distinct current version. Local numbers are dense.
    const last = versions.at(-1);
    const sameAsLast =
      last !== undefined && canonicalBundleJson(last.input) === canonicalBundleJson(current);
    const currentVersion = versions.length + (sameAsLast ? 0 : 1);
    const created = await writer.createModel({
      input: current,
      retrieval: model.definition.retrieval,
      version: currentVersion,
      futureLinkId,
      defaultScopeMode: scope.defaultScope.mode,
    });
    if (
      created.organizationId !== org ||
      created.key !== current.key ||
      created.version !== currentVersion
    )
      missing();
    mapping.models.set(model.ref, {
      id: created.id,
      key: created.key,
      version: created.version,
      action: "create",
    });
    for (const [index, version] of versions.entries()) {
      if (
        !structural.decisions.some(
          (d) => d.kind === "version" && d.ref === version.ref && d.action === "create",
        )
      )
        missing();
      const number = index + 1;
      mapping.versions.set(version.ref, { modelId: created.id, version: number });
      if (number !== currentVersion)
        historical.push({ modelId: created.id, version: number, input: version.input });
    }
  }
  // All current models exist now, including children referenced only by history.
  for (const version of historical)
    await writer.createHistoricalVersion(version.modelId, version.version, version.input);
  for (const target of functional.privacyTargets) {
    if (target.id !== null) continue;
    if (
      !functional.decisions.some(
        (d) => d.kind === "privacy" && d.ref === target.ref && d.action === "create",
      )
    )
      missing();
    assertCan(actor, "confidentialites:create");
    mapping.privacy.set(target.ref, await writer.createPrivacy(target.input));
  }
  if (
    mapping.models.size !== deps.models.length ||
    mapping.versions.size !== deps.modelVersions.length ||
    mapping.templates.size !== structural.decisions.filter((d) => d.kind === "template").length ||
    mapping.privacy.size !== functional.decisions.filter((d) => d.kind === "privacy").length
  )
    missing();
  return { mapping, composed };
}
