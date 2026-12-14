import { type Actor, actorCan, assertCan, organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import type { PlannedTemplate } from "@/application/ports/chatbot-bundle-template-plan";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { VisualTemplateRepository } from "@/application/ports/visual-template-repository";
import type { FicheCollecteInput } from "@/domain/entities/fiche-collecte";
import {
  DEFAULT_TEMPLATE_IDENTIFICATION_MODES,
  type TemplateIdentificationMode,
} from "@/domain/entities/visual-template";
import type { ExportedFicheModel } from "@/domain/fiche-model-bundle";
import type { BundleIssue, BundleValidation } from "./validate-bundle";

// B03.A: partial, read-only inspection. This is NOT a commit-authorizing plan.
// Readers must be scoped to the active tenant and a common fresh read snapshot.
export type StructuralInspectionReaders = {
  models: Pick<FicheCollecteRepository, "findByKey" | "listVersions">;
  templates: Pick<
    VisualTemplateRepository,
    "listForOrganization" | "findAssignedById" | "findVersionForOrganization"
  >;
  parse: (text: string) => BundleValidation;
  sha256: (canonicalManifest: string) => string;
  /** Internal archive-only callback, backed by verified request bytes. */
  planArchiveTemplate?: (
    organizationId: string,
    dependency: TemplateDependency,
    reserved: ReadonlySet<string>,
  ) => Promise<PlannedTemplate | null>;
  planArchiveTemplateFromBytes?: (
    organizationId: string,
    dependency: TemplateDependency,
    bytes: Uint8Array,
    reserved?: ReadonlySet<string>,
  ) => Promise<PlannedTemplate | null>;
};
type ModelDependency = {
  ref: string;
  definition: ExportedFicheModel;
  scope: { mode: "global" | "restricted"; links?: "self"[] };
  defaultScope: { mode: "global" | "restricted" | "none"; links?: "self"[] };
};
type VersionDependency = { ref: string; modelRef: string; definition: FicheCollecteInput };
export type TemplateDependency = {
  ref: string;
  publisherId: string;
  key: string;
  version: string;
  manifestSha256?: string;
  packageAssetRef?: string;
};
type Channel = {
  enabled: boolean;
  templateRef: string | null;
  identificationMode: TemplateIdentificationMode;
};
type StructuralBundle = {
  dependencies: {
    models: ModelDependency[];
    modelVersions: VersionDependency[];
    templates: TemplateDependency[];
  };
  chatbot: { channels: Record<"page" | "widget", Channel> };
};
type Decision = {
  kind: "model" | "version" | "template";
  ref: string;
  action: "create" | "reuse" | "blocked" | "choice_required";
  code: string;
};
export type StructuralInspection =
  | { ok: false; issues: BundleIssue[] }
  | {
      ok: true;
      stage: "structural";
      readyToImport: false;
      organizationId: string;
      actorId: string;
      decisions: Decision[];
      targets: {
        models: {
          ref: string;
          id: string;
          version: number;
          updatedAt: string;
          extendAcl?: boolean;
        }[];
        versions: { ref: string; modelId: string; version: number }[];
        templates: {
          ref: string;
          templateId: string;
          versionId: string;
          version: string;
          manifestSha256: string;
        }[];
      };
      plannedTemplates?: PlannedTemplate[];
      exposureReviewRequired: string[];
    };

/** Stable local JSON encoding: sorted object keys, array order preserved.
 * This is the proposed v1 manifest digest encoding, not RFC 8785/JCS.
 */
export function canonicalBundleJson(value: unknown): string {
  function sorted(v: unknown): unknown {
    if (Array.isArray(v)) return v.map(sorted);
    if (v !== null && typeof v === "object") {
      return Object.fromEntries(
        Object.entries(v)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .filter(([, item]) => item !== undefined)
          .map(([key, item]) => [key, sorted(item)]),
      );
    }
    return v;
  }
  return JSON.stringify(sorted(value)) ?? "";
}
function definition(input: FicheCollecteInput): FicheCollecteInput {
  return {
    key: input.key,
    label: input.label,
    description: input.description,
    intent: input.intent,
    fields: input.fields,
    statuses: input.statuses,
    renderTemplate: input.renderTemplate,
    instructions: input.instructions,
  };
}
function equal(a: unknown, b: unknown): boolean {
  return canonicalBundleJson(a) === canonicalBundleJson(b);
}
function modelRefs(value: unknown): Set<string> {
  if (
    !Array.isArray(value) ||
    value.length > 20 ||
    value.some((ref) => typeof ref !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(ref)) ||
    new Set(value).size !== value.length
  )
    throw new ValidationError("Options d'inspection invalides");
  return new Set<string>(value);
}
function options(value: unknown): { reuse: Set<string>; replace: Set<string> } {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new ValidationError("Options d'inspection invalides");
  if (Object.keys(value).some((key) => key !== "reuseModelRefs" && key !== "replaceModelRefs"))
    throw new ValidationError("Options d'inspection invalides");
  const raw = value as Record<string, unknown>;
  return {
    reuse: modelRefs(Object.hasOwn(raw, "reuseModelRefs") ? raw.reuseModelRefs : []),
    replace: modelRefs(Object.hasOwn(raw, "replaceModelRefs") ? raw.replaceModelRefs : []),
  };
}

export async function inspectStructuralDependencies(
  readers: StructuralInspectionReaders,
  actor: Actor,
  text: string,
  input: unknown = {},
): Promise<StructuralInspection> {
  const organizationId = organizationOf(actor);
  assertCan(actor, "links:import");
  assertCan(actor, "links:create");
  assertCan(actor, "project:read");
  assertCan(actor, "project:write");
  const { reuse, replace } = options(input);
  const parsed = readers.parse(text);
  if (!parsed.ok) return parsed;
  // Trusted parser B01 validates the exact versioned contract before this cast.
  const bundle = parsed.bundle as StructuralBundle;
  const { models, modelVersions, templates } = bundle.dependencies;
  if (models.length > 20 || modelVersions.length > 100 || templates.length > 20)
    throw new ValidationError("Trop de dépendances structurelles");
  if ([...reuse].some((ref) => !models.some((m) => m.ref === ref)))
    throw new ValidationError("Référence de réemploi inconnue");
  if (models.length > 0) assertCan(actor, "fiches_collecte:read");
  if (templates.length > 0) assertCan(actor, "visualtemplates:read");
  const result: Extract<StructuralInspection, { ok: true }> = {
    ok: true,
    stage: "structural",
    readyToImport: false,
    organizationId,
    actorId: actor.id,
    decisions: [],
    targets: { models: [], versions: [], templates: [] },
    exposureReviewRequired: [],
  };
  const decision = (
    kind: Decision["kind"],
    ref: string,
    action: Decision["action"],
    code: string,
  ) => {
    result.decisions.push({ kind, ref, action, code });
  };
  for (const m of models) {
    const existing = await readers.models.findByKey(organizationId, m.definition.key);
    const versions = modelVersions.filter((v) => v.modelRef === m.ref);
    let action: Decision["action"];
    let code: string;
    if (existing !== null && replace.has(m.ref) && !reuse.has(m.ref)) {
      action = "create";
      code = "model_replace_confined";
    } else if (existing === null) {
      if (reuse.has(m.ref)) {
        action = "blocked";
        code = "reuse_target_missing";
      } else if (
        !actorCan(actor, "fiches_collecte:create") ||
        !actorCan(actor, "fiches_collecte:update")
      ) {
        action = "blocked";
        code = "model_write_forbidden";
      } else {
        action = "create";
        code = "create_confined_model";
      }
    } else if (existing.organizationId !== organizationId || existing.key !== m.definition.key) {
      action = "blocked";
      code = "model_unavailable";
    } else if (
      !equal(definition(existing), definition(m.definition)) ||
      !equal(existing.retrieval, m.definition.retrieval)
    ) {
      action =
        !reuse.has(m.ref) &&
        actorCan(actor, "fiches_collecte:create") &&
        actorCan(actor, "fiches_collecte:update")
          ? "choice_required"
          : "blocked";
      code = action === "choice_required" ? "model_rename_required" : "model_conflict";
    } else if (existing.scopeMode === "restricted") {
      if (!reuse.has(m.ref)) {
        const canReuse =
          actorCan(actor, "fiches_collecte:create") && actorCan(actor, "fiches_collecte:update");
        action = canReuse ? "choice_required" : "blocked";
        code = canReuse ? "model_reuse_confirmation_required" : "model_scope_conflict";
      } else if (!actorCan(actor, "fiches_collecte:update")) {
        action = "blocked";
        code = "model_scope_conflict";
      } else {
        action = "reuse";
        code = "model_compatible_acl_extended";
        result.targets.models.push({
          ref: m.ref,
          id: existing.id,
          version: existing.version,
          updatedAt: existing.updatedAt,
          extendAcl: true,
        });
        result.exposureReviewRequired.push(m.ref);
      }
    } else if (!reuse.has(m.ref)) {
      action = "choice_required";
      code = "model_reuse_confirmation_required";
    } else {
      action = "reuse";
      code = "model_compatible";
      result.targets.models.push({
        ref: m.ref,
        id: existing.id,
        version: existing.version,
        updatedAt: existing.updatedAt,
      });
      // No record lookup or inference of exposure in this structural stage.
      result.exposureReviewRequired.push(m.ref);
    }
    decision("model", m.ref, action, code);
    if (action === "reuse" && existing !== null && versions.length > 0) {
      const history = await readers.models.listVersions(organizationId, existing.id);
      for (const v of versions) {
        const matches =
          history.length > 1000
            ? []
            : history.filter(
                (row) =>
                  row.ficheCollecteId === existing.id &&
                  Number.isSafeInteger(row.version) &&
                  row.version > 0 &&
                  equal(definition(row), definition(v.definition)),
              );
        const match = matches.length === 1 ? matches[0] : undefined;
        if (match === undefined)
          decision(
            "version",
            v.ref,
            "blocked",
            history.length > 1000
              ? "version_history_limit"
              : matches.length > 1
                ? "version_ambiguous"
                : "version_missing",
          );
        else {
          decision("version", v.ref, "reuse", "version_compatible");
          result.targets.versions.push({
            ref: v.ref,
            modelId: existing.id,
            version: match.version,
          });
        }
      }
    } else {
      for (const v of versions)
        decision(
          "version",
          v.ref,
          action === "create"
            ? "create"
            : action === "choice_required"
              ? "choice_required"
              : "blocked",
          action === "create" ? "create_historical_definition" : "model_unresolved",
        );
    }
  }
  const installed =
    templates.length === 0 ? [] : await readers.templates.listForOrganization(organizationId);
  if (installed.length > 1000)
    throw new ValidationError("Catalogue installé trop volumineux pour cette inspection");
  for (const t of templates) {
    const matches: {
      templateId: string;
      versionId: string;
      version: string;
      manifestSha256: string;
      channelCompatible: boolean;
    }[] = [];
    for (const candidate of installed) {
      if (
        candidate.key !== t.key ||
        candidate.disabledAt !== null ||
        (candidate.ownerOrganizationId !== null && candidate.ownerOrganizationId !== organizationId)
      )
        continue;
      const assigned = await readers.templates.findAssignedById(organizationId, candidate.id);
      if (
        assigned === null ||
        assigned.id !== candidate.id ||
        assigned.key !== t.key ||
        assigned.disabledAt !== null ||
        (assigned.ownerOrganizationId !== null && assigned.ownerOrganizationId !== organizationId)
      )
        continue;
      const v = await readers.templates.findVersionForOrganization(
        organizationId,
        assigned.id,
        t.version,
      );
      if (
        v === null ||
        v.templateId !== assigned.id ||
        v.version !== t.version ||
        v.disabledAt !== null ||
        v.healthStatus === "error" ||
        v.manifest.id !== t.key ||
        v.manifest.version !== t.version ||
        v.manifest.publisher.id !== t.publisherId
      )
        continue;
      const manifestSha256 = readers.sha256(canonicalBundleJson(v.manifest));
      if (!/^[a-f0-9]{64}$/.test(manifestSha256))
        throw new ValidationError("Empreinte de manifeste invalide");
      const channelCompatible = (["page", "widget"] as const).every((surface) => {
        const channel = bundle.chatbot.channels[surface];
        return (
          channel.templateRef !== t.ref ||
          !channel.enabled ||
          ((surface !== "widget" || v.manifest.ui.widget !== undefined) &&
            (v.manifest.identificationModes ?? DEFAULT_TEMPLATE_IDENTIFICATION_MODES).includes(
              channel.identificationMode,
            ))
        );
      });
      matches.push({
        templateId: assigned.id,
        versionId: v.id,
        version: v.version,
        manifestSha256,
        channelCompatible,
      });
    }
    // Ambiguous identity is blocked even when one candidate matches the digest.
    const match = matches.length === 1 ? matches[0] : undefined;
    if (matches.length === 0 && readers.planArchiveTemplate && t.packageAssetRef) {
      if (!actorCan(actor, "visualtemplates:upload")) {
        decision("template", t.ref, "blocked", "template_upload_forbidden");
        continue;
      }
      const planned = await readers.planArchiveTemplate(
        organizationId,
        t,
        new Set(result.plannedTemplates?.map((entry) => entry.manifest.id) ?? []),
      );
      if (planned !== null) {
        const compatible = (["page", "widget"] as const).every((surface) => {
          const channel = bundle.chatbot.channels[surface];
          return (
            channel.templateRef !== t.ref ||
            !channel.enabled ||
            ((surface !== "widget" || planned.manifest.ui.widget !== undefined) &&
              (
                planned.manifest.identificationModes ?? DEFAULT_TEMPLATE_IDENTIFICATION_MODES
              ).includes(channel.identificationMode))
          );
        });
        if (compatible) {
          result.plannedTemplates ??= [];
          result.plannedTemplates.push(planned);
          decision("template", t.ref, "create", "template_private_install_planned");
          continue;
        }
        decision("template", t.ref, "blocked", "template_channel_incompatible");
        continue;
      }
    }
    if (match === undefined)
      decision(
        "template",
        t.ref,
        "blocked",
        matches.length > 1 ? "template_ambiguous" : "template_install_required",
      );
    else if (t.manifestSha256 !== undefined && t.manifestSha256 !== match.manifestSha256) {
      // A same-key template with different content is a private alias, not a
      // platform reuse and not a destructive overwrite.
      if (
        readers.planArchiveTemplate &&
        t.packageAssetRef &&
        actorCan(actor, "visualtemplates:upload")
      ) {
        const planned = await readers.planArchiveTemplate(
          organizationId,
          t,
          new Set(result.plannedTemplates?.map((entry) => entry.manifest.id) ?? []),
        );
        if (planned !== null) {
          result.plannedTemplates ??= [];
          result.plannedTemplates.push(planned);
          decision("template", t.ref, "create", "template_private_install_planned");
          continue;
        }
      }
      decision("template", t.ref, "blocked", "template_digest_mismatch");
    } else if (!match.channelCompatible)
      decision("template", t.ref, "blocked", "template_channel_incompatible");
    else {
      decision(
        "template",
        t.ref,
        "reuse",
        t.manifestSha256 === undefined ? "template_identity_only" : "template_digest_verified",
      );
      result.targets.templates.push({
        ref: t.ref,
        templateId: match.templateId,
        versionId: match.versionId,
        version: match.version,
        manifestSha256: match.manifestSha256,
      });
    }
  }
  return result;
}
