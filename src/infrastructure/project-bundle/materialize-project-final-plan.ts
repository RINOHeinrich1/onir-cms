import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { type Actor, actorCan, organizationOf } from "@/application/actor";
import {
  ConflictError,
  OrganizationChatbotLimitError,
  ValidationError,
} from "@/application/errors";
import { buildBusinessViewCatalog } from "@/application/use-cases/business-views/catalog-loader";
import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import { resolvePortableWebhookConfig } from "@/application/use-cases/chatbot-bundle/portable-webhook-shape";
import { resolveModelDefinition } from "@/application/use-cases/fiche/manage-fiches";
import { validateDataResources } from "@/application/use-cases/fiches/resources/validate-data-resources";
import { resolveLinkChannels } from "@/application/use-cases/links/link-channels";
import { parseLabel, parseLinkQuotas } from "@/application/use-cases/links/link-fields";
import type { StructuralTarget } from "@/application/use-cases/project-bundle/resolve-structure";
import { templateParamAssetUrl } from "@/application/use-cases/template-params/manage-template-param-assets";
import { installVisualTemplateForOrganization } from "@/application/use-cases/visual-templates/install-visual-template";
import { publishTemplateFicheBinding } from "@/application/use-cases/visual-templates/manage-template-fiche-bindings";
import { publishTemplateBusinessViewBinding } from "@/application/use-cases/visual-templates/publish-template-business-view-binding";
import type { BusinessViewParameterDefinition } from "@/domain/business-views/parameter-contract";
import {
  type BusinessViewSurface,
  businessViewOutputColumns,
  validateAttachmentConfiguration,
} from "@/domain/business-views/runtime-attachment";
import {
  type ChatLinkChannels,
  legacyChannelFields,
  parseLinkSources,
} from "@/domain/entities/chat";
import type { TemplateDefinition } from "@/domain/entities/chat-template";
import { parseChatbotConfigForPersistence } from "@/domain/entities/chatbot-config";
import {
  type FicheCollecte,
  type FicheCollecteInput,
  validateFicheCollecte,
} from "@/domain/entities/fiche-collecte";
import { findFicheStatus } from "@/domain/entities/fiche-status";
import { ficheResourceForField } from "@/domain/fiche-resource";
import {
  assertSearchToolConfigAllowedForLink,
  defaultSearchToolConfig,
} from "@/domain/fiche-search-tool-config";
import { generateLinkToken, hashLinkToken } from "@/domain/link-token";
import type { ProjectSpec } from "@/domain/project-bundle/contracts";
import type { FinalProjectOperation } from "@/domain/project-bundle/final-plan";
import { validateTemplateData } from "@/domain/validate-template-data";
import { structuralWriter } from "@/infrastructure/chatbot-bundle/structural-import-transaction";
import {
  packageManifestDigest,
  packageSha256Hex,
} from "@/infrastructure/chatbot-bundle/verify-template-package";
import { pgAiProviderModelRepository } from "@/infrastructure/db/ai-model-repository";
import { pgAiProviderRepository } from "@/infrastructure/db/ai-provider-repository";
import { pgBusinessViewAttachmentRepository } from "@/infrastructure/db/business-views/business-view-attachment-repository";
import { pgBusinessViewRepository } from "@/infrastructure/db/business-views/business-view-repository";
import { compileBusinessViewPlan } from "@/infrastructure/db/business-views/compile-business-view";
import { readChatLinkForBundle } from "@/infrastructure/db/chat-link-repository";
import {
  insertBundleConfigInTransaction,
  insertBundleLinkInTransaction,
} from "@/infrastructure/db/chatbot-provisioning-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { insertFicheInTransaction } from "@/infrastructure/db/fiche-repository";
import { registerFicheResourceInTransaction } from "@/infrastructure/db/fiche-resource-repository";
import { assertCanStoreExact } from "@/infrastructure/db/storage-quota-repository";
import { pgTemplateFicheBindingRepository } from "@/infrastructure/db/template-fiche-data-repository";
import { pgTemplateParamAssetRepository } from "@/infrastructure/db/template-param-asset-repository";
import { pgVisualTemplateRepository } from "@/infrastructure/db/visual-template-repository";
import { insertWebhookEndpointInTransaction } from "@/infrastructure/db/webhook-endpoint-repository";
import { assertPreparedObject } from "@/infrastructure/storage/prepared-media-object";
import { encryptLinkToken } from "@/lib/link-crypto";
import type { ProjectFinalCommitMaterializer } from "./commit-final-plan";
import type { ProjectPhysicalMapping } from "./project-final-plan-archive";

type Subject = FinalProjectOperation["subject"];
type OperationAction = FinalProjectOperation["action"];
const SUPPORTED_ACTIONS = new Set<OperationAction>([
  "import_verified_asset",
  "reuse_template_package",
  "recheck_storage_capacity",
  "create_project_inactive",
  "preserve_access_policy",
  "reuse_template",
  "install_template",
  "create_model",
  "reuse_model",
  "create_model_version",
  "reuse_model_version",
  "create_privacy_policy",
  "reuse_privacy_policy",
  "assign_profile",
  "create_record",
  "preserve_source_disabled",
  "preserve_empty_selection",
  "expose_declared_source",
  "preserve_legacy_sources",
  "create_view",
  "create_attachment",
  "preserve_attachment_disabled",
  "publish_binding",
  "mask_default_binding",
  "leave_binding_unbound",
  "create_webhook_disabled",
  "inherit_response_route",
  "assign_preferred_model",
  "materialize_configuration",
  "defer_secret_value",
  "recheck_project_capacity",
]);
const ASSET_MARKER = "$asset";
function subjectRef(subject: Subject): string | null {
  return "ref" in subject ? subject.ref : null;
}
function replaceAssetMarkers(value: unknown, mapping: ReadonlyMap<string, string>): unknown {
  if (Array.isArray(value)) return value.map((child) => replaceAssetMarkers(child, mapping));
  if (value !== null && typeof value === "object") {
    const object = value as Record<string, unknown>;
    if (Object.hasOwn(object, ASSET_MARKER)) {
      if (Object.keys(object).length !== 1 || typeof object[ASSET_MARKER] !== "string")
        throw new ValidationError("Marqueur d'asset invalide");
      const mapped = mapping.get(object[ASSET_MARKER]);
      if (mapped === undefined) throw new ConflictError("Référence d'asset non résolue");
      return mapped;
    }
    return Object.fromEntries(
      Object.entries(object).map(([key, child]) => [key, replaceAssetMarkers(child, mapping)]),
    );
  }
  return value;
}
async function modelDefinition(
  models: ReturnType<typeof pgFicheCollecteRepository>,
  organizationId: string,
  model: FicheCollecte,
): Promise<TemplateDefinition> {
  return resolveModelDefinition(models, organizationId, model);
}
function sameJson(a: unknown, b: unknown): boolean {
  return canonicalBundleJson(a) === canonicalBundleJson(b);
}
function mapSnapshot(
  snapshot: Record<string, unknown>,
  models: ReadonlyMap<string, { id: string }>,
  versions: ReadonlyMap<string, { modelId: string; version: number }>,
): Record<string, unknown> {
  const { sourceModelRef, sourceModelVersionRef, subFiches, ...rest } = snapshot;
  let sourceFicheId: string | undefined;
  let sourceVersion: number | undefined;
  if (typeof sourceModelRef === "string") {
    const model = models.get(sourceModelRef);
    if (!model) throw new ConflictError("Référence de snapshot modèle non résolue");
    sourceFicheId = model.id;
  }
  if (typeof sourceModelVersionRef === "string") {
    const version = versions.get(sourceModelVersionRef);
    if (!version) throw new ConflictError("Référence de version de snapshot non résolue");
    if (sourceFicheId !== undefined && version.modelId !== sourceFicheId)
      throw new ConflictError("Version de snapshot incohérente");
    sourceVersion = version.version;
  }
  return {
    ...rest,
    ...(sourceFicheId === undefined ? {} : { sourceFicheId }),
    ...(sourceVersion === undefined ? {} : { sourceVersion }),
    ...(Array.isArray(subFiches)
      ? {
          subFiches: subFiches.map((child) =>
            mapSnapshot(child as Record<string, unknown>, models, versions),
          ),
        }
      : {}),
  };
}
function remapViewPlan(
  plan: ProjectSpec["businessViews"][number]["plan"],
  ids: ReadonlyMap<string, string>,
) {
  const sourcePlan = plan.plan;
  function fields(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(fields);
    if (value === null || typeof value !== "object") return value;
    const node = value as Record<string, unknown>;
    if (node.kind === "literal") return node;
    if (node.kind === "field" && typeof node.modelId === "string") {
      const mapped = ids.get(node.modelId);
      return { ...node, modelId: mapped ?? node.modelId };
    }
    return Object.fromEntries(Object.entries(node).map(([key, child]) => [key, fields(child)]));
  }
  return {
    ...plan,
    plan: {
      ...sourcePlan,
      source: { modelId: ids.get(sourcePlan.source.modelId) ?? sourcePlan.source.modelId },
      ...(sourcePlan.select === undefined ? {} : { select: fields(sourcePlan.select) }),
      ...(sourcePlan.where === undefined ? {} : { where: fields(sourcePlan.where) }),
      ...(sourcePlan.groupBy === undefined ? {} : { groupBy: fields(sourcePlan.groupBy) }),
      ...(sourcePlan.metrics === undefined ? {} : { metrics: fields(sourcePlan.metrics) }),
      ...(sourcePlan.having === undefined ? {} : { having: fields(sourcePlan.having) }),
    },
  } as ProjectSpec["businessViews"][number]["plan"];
}
function remapMappingItem(
  item: unknown,
  models: ReadonlyMap<string, { id: string; key: string; version: number }>,
  versions: ReadonlyMap<string, { modelId: string; version: number }>,
): Record<string, unknown> {
  if (item === null || typeof item !== "object" || Array.isArray(item)) return {};
  return Object.fromEntries(
    Object.entries(item as Record<string, unknown>).map(([key, raw]) => {
      if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return [key, raw];
      const node = raw as Record<string, unknown>;
      if (node.kind !== "object" && node.kind !== "array") return [key, node];
      const modelRef = node.modelRef;
      const versionRef = node.modelVersionRef;
      if (typeof modelRef !== "string" || typeof versionRef !== "string")
        throw new ConflictError("Mapping de binding incomplet");
      const model = models.get(modelRef);
      const version = versions.get(versionRef);
      if (!model || !version || version.modelId !== model.id || version.version !== model.version)
        throw new ConflictError("Version historique ou modèle non résolu pour un binding");
      const { modelRef: _m, modelVersionRef: _v, ...rest } = node;
      return [
        key,
        {
          ...rest,
          modelId: model.id,
          modelVersion: model.version,
          item: remapMappingItem(node.item, models, versions),
        },
      ];
    }),
  );
}

/** Real PostgreSQL materializer for D2. Always runs inside D1's transaction
 * PoolClient, reuses native writers/validators and never opens a connection or
 * transaction. Physical file operations are refused before any business write. */
export const materializeProjectFinalPlanInTransaction: ProjectFinalCommitMaterializer = async ({
  client,
  actor,
  plan,
  inspection,
  secretValues,
  projectId: preparedProjectId,
  physical,
}) => {
  const org = organizationOf(actor);
  const { spec, preview, structuralTargets } = inspection;
  const projectId = preparedProjectId ?? randomUUID();
  if (spec.project.type !== "standard")
    throw new ValidationError("Type de projet spécifique non pris en charge");
  if (spec.project.legacySources.kind !== "explicit")
    throw new ConflictError("Sources historiques non résolues");
  if (spec.project.registration.kind !== "explicit")
    throw new ConflictError("Politique d'inscription non résolue");
  const hasDeclaredPhysical =
    spec.dependencies.assets.length > 0 ||
    spec.dependencies.templates.some((t) => t.packageAssetRef !== undefined);
  if (hasDeclaredPhysical && physical === undefined)
    throw new ValidationError("Ressources physiques non préparées");
  for (const operation of plan.operations) {
    if (!SUPPORTED_ACTIONS.has(operation.action))
      throw new ValidationError("Action de plan non prise en charge");
  }
  if (plan.activation.project !== "inactive_only" || plan.activation.webhooks !== "disabled_only")
    throw new ConflictError("Politique d'activation refusée");

  const db = {
    query: client.query.bind(client),
    connect(): never {
      throw new Error("Nested connection forbidden in project provisioning");
    },
    transactional: true,
  } as unknown as Pick<Pool, "query" | "connect"> & { transactional: true };
  const dbPool = db as unknown as Pool;
  const modelsRepo = pgFicheCollecteRepository(db, { bypassCache: true });
  const templatesRepo = pgVisualTemplateRepository(db);
  const viewsRepo = pgBusinessViewRepository(dbPool);
  const attachmentsRepo = pgBusinessViewAttachmentRepository(dbPool);
  const ficheBindingsRepo = pgTemplateFicheBindingRepository(db);
  const writer = structuralWriter(client, org, actor.id, projectId);
  const pending = new Map<string, FinalProjectOperation>();
  for (const operation of plan.operations) {
    const key = JSON.stringify([operation.action, operation.subject]);
    if (pending.has(key)) throw new ConflictError("Opération de plan dupliquée");
    pending.set(key, operation);
  }
  const takeOne = (
    action: OperationAction,
    predicate: (subject: Subject) => boolean = () => true,
  ): FinalProjectOperation => {
    const matches = [...pending.entries()].filter(
      ([, op]) => op.action === action && predicate(op.subject),
    );
    if (matches.length !== 1)
      throw new ConflictError("Opération de plan absente, dupliquée ou incohérente");
    pending.delete(matches[0]![0]);
    return matches[0]![1];
  };
  function targetOf<K extends StructuralTarget["kind"]>(
    kind: K,
    ref: string,
  ): Extract<StructuralTarget, { kind: K }> | undefined {
    const row = structuralTargets.find(
      (entry) => entry.subject.kind === kind && "ref" in entry.subject && entry.subject.ref === ref,
    );
    return row && row.target.kind === kind
      ? (row.target as Extract<StructuralTarget, { kind: K }>)
      : undefined;
  }
  const modelMap = new Map<
    string,
    { id: string; key: string; version: number; action: "create" | "reuse" }
  >();
  const versionMap = new Map<string, { modelId: string; version: number }>();
  const privacyMap = new Map<string, string>();
  const templateMap = new Map<string, { templateId: string; versionId: string; version: string }>();
  const recordMap = new Map<string, { id: string; modelRef: string }>();
  const viewMap = new Map<
    string,
    { id: string; definition: Record<string, unknown>[]; outputColumns: string[] }
  >();
  const attachmentMap = new Map<string, string>();

  // D3 physical prerequisites are already verified/PUT in the journal phase;
  // this transaction only consumes exact plan actions and registers native rows.
  const ficheResourceMap = new Map<
    string,
    { key: string; mime: string; sizeBytes: number; sha256: string }
  >();
  const templateParamMap = new Map<
    string,
    { key: string; mime: string; sizeBytes: number; sha256: string }
  >();
  const packageMap = new Map<string, { manifestSha256: string; contentDigest: string }>();
  for (const asset of spec.dependencies.assets) {
    if (asset.kind === "template_package") {
      takeOne("reuse_template_package", (s) => s.kind === "asset" && subjectRef(s) === asset.ref);
      const evidence = physical?.packages.get(asset.ref);
      if (!evidence) throw new ConflictError("Package local réutilisé non vérifié");
      packageMap.set(asset.ref, evidence);
      continue;
    }
    takeOne("import_verified_asset", (s) => s.kind === "asset" && subjectRef(s) === asset.ref);
    const mapped =
      asset.kind === "fiche_resource"
        ? physical?.ficheResources.get(asset.ref)
        : physical?.templateParams.get(asset.ref);
    if (!mapped) throw new ConflictError("Inventaire physique de plan incomplet");
    if (
      mapped.mime !== asset.mime ||
      mapped.sizeBytes !== asset.sizeBytes ||
      mapped.sha256 !== asset.sha256 ||
      !mapped.key.startsWith(`orgs/${org}/`)
    )
      throw new ConflictError("Inventaire physique de plan incohérent");
    const prepared = {
      key: mapped.key,
      organizationId: org,
      ...(asset.kind === "fiche_resource"
        ? {
            namespace: "fiche-resource" as const,
            ...(asset.customExtension === undefined
              ? {}
              : { customExtension: asset.customExtension }),
          }
        : {}),
      contentType: mapped.mime,
      sizeBytes: mapped.sizeBytes,
      sha256: mapped.sha256,
    };
    assertPreparedObject(prepared);
    if (asset.kind === "fiche_resource") ficheResourceMap.set(asset.ref, mapped);
    else templateParamMap.set(asset.ref, mapped);
  }
  // Templates: install existing platform records or lock reused native rows.
  for (const dep of spec.dependencies.templates) {
    const target = targetOf("template", dep.ref);
    if (!target) throw new ConflictError("Template cible non résolu");
    if (target.operation === "install") {
      takeOne("install_template", (s) => s.kind === "template" && subjectRef(s) === dep.ref);
      if (!actorCan(actor, "visualtemplates:install"))
        throw new ConflictError("Installation de template non autorisée");
      await installVisualTemplateForOrganization(
        { templates: templatesRepo },
        actor,
        target.templateId,
      );
    } else {
      takeOne("reuse_template", (s) => s.kind === "template" && subjectRef(s) === dep.ref);
    }
    await writer.lockTemplate(target.templateId, target.versionId);
    const version = await templatesRepo.findVersionForOrganization(
      org,
      target.templateId,
      target.version,
    );
    if (
      !version ||
      version.id !== target.versionId ||
      version.version !== target.version ||
      (dep.packageAssetRef !== undefined &&
        (packageMap.get(dep.packageAssetRef)?.manifestSha256 !== target.manifestSha256 ||
          packageManifestDigest(version.manifest) !== target.manifestSha256 ||
          version.integrity !== target.integrity))
    )
      throw new ConflictError("Template cible modifié");
    templateMap.set(dep.ref, {
      templateId: target.templateId,
      versionId: target.versionId,
      version: target.version,
    });
  }

  // Privacy policies.
  for (const dep of spec.dependencies.privacyPolicies) {
    const target = targetOf("privacy", dep.ref);
    if (!target) throw new ConflictError("Politique de confidentialité non résolue");
    if (target.operation === "reuse") {
      takeOne("reuse_privacy_policy", (s) => s.kind === "privacy" && subjectRef(s) === dep.ref);
      await writer.lockPrivacy(target.id);
      privacyMap.set(dep.ref, target.id);
    } else {
      takeOne("create_privacy_policy", (s) => s.kind === "privacy" && subjectRef(s) === dep.ref);
      const id = await writer.createPrivacy({
        titre: dep.titre,
        texte: dep.texte,
        lien: dep.lien,
        actif: dep.actif,
      });
      privacyMap.set(dep.ref, id);
    }
  }

  // Models and historical versions, dependencies first.
  const orderedModels: ProjectSpec["dependencies"]["models"][number][] = [];
  const byKey = new Map(spec.dependencies.models.map((m) => [m.definition.key, m]));
  const visiting = new Set<string>();
  const done = new Set<string>();
  function visitModel(model: ProjectSpec["dependencies"]["models"][number]) {
    if (done.has(model.ref)) return;
    if (visiting.has(model.ref)) throw new ValidationError("Cycle de modèles");
    visiting.add(model.ref);
    for (const field of model.definition.fields) {
      if (field.type === "fiche" || field.type === "tableau_de_fiches") {
        const child = field.ficheKey === undefined ? undefined : byKey.get(field.ficheKey);
        if (!child) throw new ValidationError("Sous-modèle absent");
        visitModel(child);
      }
    }
    visiting.delete(model.ref);
    done.add(model.ref);
    orderedModels.push(model);
  }
  for (const model of spec.dependencies.models) visitModel(model);

  for (const model of orderedModels) {
    const target = targetOf("model", model.ref);
    if (!target) throw new ConflictError("Modèle cible non résolu");
    const versions = spec.dependencies.modelVersions
      .filter((v) => v.modelRef === model.ref)
      .map((v, index) => ({ v, index }));
    if (target.operation === "reuse") {
      takeOne("reuse_model", (s) => s.kind === "model" && subjectRef(s) === model.ref);
      await writer.lockModel(target.id);
      const native = await modelsRepo.findById(org, target.id);
      if (
        !native ||
        native.key !== model.definition.key ||
        native.version !== target.version ||
        (native.ownershipPolicy ?? "shared") !== model.ownershipPolicy ||
        native.scopeMode !== model.scope.mode ||
        native.defaultScopeMode !== model.defaultScope.mode
      )
        throw new ConflictError("Modèle réutilisé modifié");
      modelMap.set(model.ref, {
        id: native.id,
        key: native.key,
        version: native.version,
        action: "reuse",
      });
      for (const { v } of versions) {
        const vt = targetOf("model_version", v.ref);
        if (!vt || vt.operation !== "reuse_definition" || vt.modelId !== native.id)
          throw new ConflictError("Version de modèle réutilisée non résolue");
        takeOne(
          "reuse_model_version",
          (s) => s.kind === "model_version" && subjectRef(s) === v.ref,
        );
        await writer.lockVersion(native.id, vt.version);
        const historical = await modelsRepo.findVersion(org, native.id, vt.version);
        if (!historical) throw new ConflictError("Version de modèle introuvable");
        versionMap.set(v.ref, { modelId: native.id, version: vt.version });
      }
      continue;
    }
    takeOne("create_model", (s) => s.kind === "model" && subjectRef(s) === model.ref);
    if (model.ownershipPolicy === "legacy_unknown")
      throw new ConflictError("Politique modèle non résolue");
    const checked = validateFicheCollecte({
      ...model.definition,
      ownershipPolicy: model.ownershipPolicy,
    });
    if (!checked.ok) throw new ValidationError(checked.errors.join(" ; "));
    if (model.scope.mode !== "restricted" && model.scope.mode !== "global")
      throw new ValidationError("Portée de modèle créé non prise en charge");
    const defaultScopeMode: "restricted" | "none" =
      model.defaultScope.mode === "none" ? "none" : "restricted";
    const vDefs = versions
      .map(({ v, index }) => {
        const vt = targetOf("model_version", v.ref);
        if (!vt || vt.operation !== "create_definition" || vt.modelRef !== model.ref)
          throw new ConflictError("Version de modèle à créer non résolue");
        takeOne(
          "create_model_version",
          (s) => s.kind === "model_version" && subjectRef(s) === v.ref,
        );
        if (v.definition.retrieval !== undefined)
          throw new ValidationError("Retrieval de version historique non représentable");
        const def = validateFicheCollecte({
          ...v.definition,
          ownershipPolicy: model.ownershipPolicy,
        });
        if (!def.ok) throw new ValidationError(def.errors.join(" ; "));
        return { ...v, index, input: def.value };
      })
      .sort(
        (a, b) =>
          (a.sourceVersion ?? Number.MAX_SAFE_INTEGER) -
            (b.sourceVersion ?? Number.MAX_SAFE_INTEGER) || a.index - b.index,
      );
    const last = vDefs.at(-1);
    const sameAsLast = last !== undefined && sameJson(last.input, checked.value);
    const currentVersion = vDefs.length + (sameAsLast ? 0 : 1);
    const created = await writer.createModel({
      input: checked.value as FicheCollecteInput,
      retrieval: model.definition.retrieval as never,
      version: currentVersion,
      futureLinkId: projectId,
      defaultScopeMode,
    });
    if (
      created.organizationId !== org ||
      created.key !== checked.value.key ||
      created.version !== currentVersion
    )
      throw new ConflictError("Modèle créé incohérent");
    modelMap.set(model.ref, {
      id: created.id,
      key: created.key,
      version: created.version,
      action: "create",
    });
    const historical: { modelId: string; version: number; input: FicheCollecteInput }[] = [];
    for (const [i, version] of vDefs.entries()) {
      const number = i + 1;
      versionMap.set(version.ref, { modelId: created.id, version: number });
      if (number !== currentVersion)
        historical.push({ modelId: created.id, version: number, input: version.input });
    }
    for (const version of historical)
      await writer.createHistoricalVersion(version.modelId, version.version, version.input);
  }

  // Registration profile assignment (shared model only) and access invariants.
  let profileModel: {
    id: string;
    key: string;
    version: number;
    action: "create" | "reuse";
  } | null = null;
  const profileRef = spec.project.registration.profileModelRef;
  if (profileRef !== null) {
    takeOne("assign_profile", (s) => s.kind === "profile" && subjectRef(s) === profileRef);
    const profileTarget = targetOf("profile", profileRef);
    const declared = spec.dependencies.models.find((m) => m.ref === profileRef);
    const mapped = modelMap.get(profileRef);
    if (!profileTarget || profileTarget.operation !== "assign" || !declared || !mapped)
      throw new ConflictError("Cible de profil non résolue");
    if (declared.ownershipPolicy !== "shared")
      throw new ConflictError("Profil propriétaire interdit");
    const nativeProfile = await modelsRepo.findById(org, mapped.id);
    if (!nativeProfile || (nativeProfile.ownershipPolicy ?? "shared") !== "shared")
      throw new ConflictError("Politique de profil modifiée");
    profileModel = mapped;
  }
  takeOne("preserve_access_policy");

  // Server-selected AI target; never inferred from client fields.
  let aiProviderId: string | null = null;
  let aiModel: string | null = null;
  if (spec.project.ai.mode === "inherit") {
    takeOne("inherit_response_route");
  } else {
    takeOne("assign_preferred_model");
    if (!actorCan(actor, "ai:assign")) throw new ConflictError("Affectation IA non autorisée");
    const pref = spec.project.ai;
    const providers = await pgAiProviderRepository(db).list(org);
    const matches: { providerId: string }[] = [];
    for (const provider of providers) {
      if (provider.preset !== pref.preset) continue;
      if (pref.providerLabel !== undefined && provider.label !== pref.providerLabel) continue;
      const model = await pgAiProviderModelRepository(db).findByModelId(
        org,
        provider.id,
        pref.model,
      );
      if (model?.enabled) matches.push({ providerId: provider.id });
    }
    if (matches.length !== 1) throw new ConflictError("Cible IA projet ambiguë ou indisponible");
    aiProviderId = matches[0]!.providerId;
    aiModel = pref.model;
  }

  // Real native capacity recheck before any project row is inserted.
  takeOne("recheck_project_capacity");
  const capacity = await client.query<{ max_chatbots: number | null; used: number }>(
    `SELECT o.max_chatbots, (SELECT count(*)::int FROM chat_links l WHERE l.organization_id=o.id) AS used
       FROM organizations o WHERE o.id=$1`,
    [org],
  );
  const capacityRow = capacity.rows[0];
  if (!capacityRow) throw new ConflictError("Organisation introuvable");
  if (capacityRow.max_chatbots !== null && capacityRow.used >= capacityRow.max_chatbots)
    throw new OrganizationChatbotLimitError();

  // Register physical native rows only after all pre-write checks and lock fences.
  const templateParamUrls = new Map<string, string>();
  for (const [ref, asset] of templateParamMap) {
    const row = await pgTemplateParamAssetRepository({
      query: client.query.bind(client),
    } as never).create(org, {
      storageKey: asset.key,
      mime: asset.mime,
      sizeBytes: asset.sizeBytes,
      createdBy: actor.id,
    });
    templateParamUrls.set(ref, templateParamAssetUrl(row.id));
  }
  for (const asset of ficheResourceMap.values())
    await registerFicheResourceInTransaction(client, org, asset.key, asset.mime, asset.sizeBytes);

  if (profileModel !== null) {
    const occupied = await client.query(
      "SELECT 1 FROM chat_links WHERE organization_id=$1 AND profile_model_id=$2 LIMIT 1",
      [org, profileModel.id],
    );
    if (occupied.rowCount !== 0) throw new ConflictError("Modèle de profil déjà occupé");
  }

  // Inactive project link, channels, registration, AI and quotas.
  takeOne("create_project_inactive");
  const channelsInput = Object.fromEntries(
    (["page", "widget"] as const).map((surface) => {
      const channel = spec.project.channels[surface];
      const template =
        channel.templateRef === null ? null : (templateMap.get(channel.templateRef) ?? null);
      if (channel.templateRef !== null && template === null)
        throw new ConflictError("Template de canal non résolu");
      const privacy =
        channel.privacyRef === null ? null : (privacyMap.get(channel.privacyRef) ?? null);
      if (channel.privacyRef !== null && privacy === null)
        throw new ConflictError("Politique de confidentialité de canal non résolue");
      return [
        surface,
        {
          enabled: channel.enabled,
          identificationMode: channel.identificationMode,
          confidentialiteId: privacy,
          visualTemplateId: template?.templateId ?? null,
          visualTemplateVersion: template?.version ?? null,
          visualTemplateConfig: channel.theme as Record<string, string>,
          visualTemplateParams: replaceAssetMarkers(channel.params, templateParamUrls) as Record<
            string,
            unknown
          >,
          widgetConfig: channel.widgetConfig as Record<string, unknown>,
        },
      ];
    }),
  );
  const channels: ChatLinkChannels = await resolveLinkChannels({
    type: spec.project.type,
    source: { channels: channelsInput },
    organizationId: org,
    defaultConfidentialiteId: null,
    visualTemplates: templatesRepo,
  });
  for (const surface of ["page", "widget"] as const) {
    if (
      channels[surface].enabled !== spec.project.channels[surface].enabled ||
      channels[surface].identificationMode !== spec.project.channels[surface].identificationMode
    )
      throw new ConflictError("Canaux de projet modifiés");
  }
  const quotas = parseLinkQuotas(spec.project.quotas as Record<string, unknown>);
  const expiresAt = spec.project.expiresAt;
  if (
    expiresAt !== null &&
    (typeof expiresAt !== "string" || !Number.isFinite(Date.parse(expiresAt)))
  )
    throw new ValidationError("Expiration de projet invalide");
  const srcFlags = spec.project.legacySources.flags;
  if (
    typeof srcFlags.connaissances !== "boolean" ||
    typeof srcFlags.phototheque !== "boolean" ||
    typeof srcFlags.lien !== "boolean"
  )
    throw new ValidationError("Sources legacy explicites invalides");
  const sources = parseLinkSources(srcFlags);
  const token = generateLinkToken();
  const link = {
    tokenHash: hashLinkToken(token),
    tokenEnc: encryptLinkToken(token),
    label: parseLabel(spec.project.label),
    type: spec.project.type,
    appUserId: null,
    createdBy: actor.id,
    expiresAt,
    sources,
    userStateEnabled: spec.project.userStateEnabled === true,
    ...legacyChannelFields(channels),
    channels,
    aiProviderId,
    aiModel,
    ...quotas,
  };
  await insertBundleLinkInTransaction(client, { organizationId: org, link }, projectId);
  const registeredLink = await client.query<{ actif: boolean }>(
    "SELECT actif FROM chat_links WHERE organization_id=$1 AND id=$2",
    [org, projectId],
  );
  if (registeredLink.rows[0]?.actif !== false)
    throw new ConflictError("Projet créé actif interdit");
  await client.query(
    `UPDATE chat_links SET registration_requires_approval=$3,
       registration_two_factor_required=$4, profile_model_id=$5
     WHERE organization_id=$1 AND id=$2`,
    [
      org,
      projectId,
      plan.registration.approvalRequired === true,
      plan.registration.twoFactorRequired === true,
      profileModel?.id ?? null,
    ],
  );

  // Records with native validation and exact scopes.
  for (const record of spec.records) {
    takeOne("create_record", (s) => s.kind === "record" && subjectRef(s) === record.ref);
    const mapped = modelMap.get(record.modelRef);
    if (!mapped) throw new ConflictError("Modèle de record non résolu");
    if (record.modelVersionRef !== undefined) {
      const version = versionMap.get(record.modelVersionRef);
      if (!version || version.modelId !== mapped.id || version.version !== mapped.version)
        throw new ConflictError("Version historique de record non prise en charge");
    }
    const nativeModel = await modelsRepo.findById(org, mapped.id);
    if (!nativeModel) throw new ConflictError("Modèle de record introuvable");
    const definition =
      record.definitionSnapshot === undefined
        ? await modelDefinition(modelsRepo, org, nativeModel)
        : (mapSnapshot(
            record.definitionSnapshot as Record<string, unknown>,
            modelMap,
            versionMap,
          ) as unknown as TemplateDefinition);
    if (definition.key !== nativeModel.key)
      throw new ConflictError("Snapshot de record incohérent");
    const mappedData = replaceAssetMarkers(
      record.data,
      new Map([...ficheResourceMap].map(([ref, asset]) => [ref, asset.key])),
    ) as Record<string, unknown>;
    const validated = validateTemplateData(definition, mappedData, {}, true, {
      allowFicheResource: (value) => ficheResourceForField(value, org, "image") !== null,
    });
    if (!validated.ok) throw new ValidationError(validated.errors.join(" ; "));
    await validateDataResources(definition, validated.value, org, async (key) => {
      const asset = [...ficheResourceMap.values()].find((entry) => entry.key === key);
      return asset === undefined ? null : { mime: asset.mime, sizeBytes: asset.sizeBytes };
    });
    if (!sameJson(mappedData, validated.value))
      throw new ConflictError("Normalisation de record non prise en charge");
    const statusKey =
      typeof record.qualificationStatusKey === "string" ? record.qualificationStatusKey : null;
    if (statusKey !== null) {
      const status = findFicheStatus(definition.statuses, statusKey);
      if (status === null || status.archivedAt != null)
        throw new ConflictError("Statut de record invalide");
    }
    let scopeMode: "restricted" | "none";
    let chatLinkIds: string[] = [];
    if (record.scope.mode === "none") scopeMode = "none";
    else if (
      record.scope.mode === "restricted" ||
      record.scope.mode === "global" ||
      record.scope.mode === "inherit"
    ) {
      scopeMode = "restricted";
      chatLinkIds = [projectId];
    } else throw new ConflictError("Portée de record non prise en charge");
    const created = await insertFicheInTransaction(client, org, {
      conversationId: null,
      appUserId: null,
      createdBy: actor.id,
      ficheCollecteId: nativeModel.id,
      ficheKey: nativeModel.key,
      definition,
      data: validated.value,
      scopeMode,
      chatLinkIds,
      archivee: record.archivee === true,
      qualificationStatusKey: statusKey,
    });
    recordMap.set(record.ref, { id: created.id, modelRef: record.modelRef });
  }

  // Native configuration with explicit unified and legacy sources.
  takeOne("materialize_configuration");
  takeOne("preserve_legacy_sources");
  const legacy = spec.project.legacySources;
  if (legacy.kind !== "explicit") throw new ConflictError("Sources legacy non résolues");
  if (
    legacy.connaissances.selection.refs.length > 0 ||
    legacy.medias.selection.refs.length > 0 ||
    legacy.modelSources !== null
  )
    throw new ValidationError("Références de sources historiques non prises en charge avant D3");
  const unified: Record<string, unknown> = Object.create(null);
  for (const [ref, source] of Object.entries(
    spec.project.config.informationSources.dataSources.models,
  )) {
    takeOne(
      !source.enabled
        ? "preserve_source_disabled"
        : source.mode === "selected" && (source.recordRefs ?? []).length === 0
          ? "preserve_empty_selection"
          : "expose_declared_source",
      (s) => s.kind === "source_model" && subjectRef(s) === ref,
    );
    const mapped = modelMap.get(ref);
    if (!mapped) throw new ConflictError("Modèle de source non résolu");
    const ficheIds = (source.recordRefs ?? []).map((recordRef) => {
      const record = recordMap.get(recordRef);
      if (!record) throw new ConflictError("Record de source non résolu");
      return record.id;
    });
    unified[mapped.key] = {
      enabled: source.enabled,
      mode: source.mode,
      ficheIds,
      fieldUsage: source.fieldUsage,
    };
  }
  const ficheTypes = legacy.fiches.modelRefs.map((ref) => {
    const mapped = modelMap.get(ref);
    if (!mapped) throw new ConflictError("Modèle de source legacy non résolu");
    return mapped.key;
  });
  const legacyFiches = { ...legacy.fiches, ficheTypes, enabled: legacy.fiches.enabled };
  const rawConfig = {
    ...spec.project.config,
    fiches: spec.project.config.fiches.map((snapshot) =>
      mapSnapshot(snapshot as Record<string, unknown>, modelMap, versionMap),
    ),
    informationSources: {
      fiches: legacyFiches,
      connaissances: {
        enabled: legacy.connaissances.enabled,
        selection: { mode: legacy.connaissances.selection.mode, ids: [] },
        maxEntries: legacy.connaissances.maxEntries,
      },
      medias: {
        ...legacy.medias,
        selection: { mode: legacy.medias.selection.mode, ids: [] },
      },
      dataSources: { models: unified },
    },
  };
  const parsedConfig = parseChatbotConfigForPersistence(rawConfig);
  if (!parsedConfig.ok) throw new ValidationError(parsedConfig.errors.join(" ; "));
  assertSearchToolConfigAllowedForLink(
    channels,
    parsedConfig.value.informationSources?.fiches ??
      parsedConfig.value.searchTool ??
      defaultSearchToolConfig(),
  );
  await insertBundleConfigInTransaction(
    client,
    {
      organizationId: org,
      link: link as never,
      config: parsedConfig.value,
      records: [],
      createdBy: actor.id,
    },
    projectId,
  );

  // Native business views, attachments and bindings.
  for (const view of spec.businessViews) {
    takeOne("create_view", (s) => s.kind === "view" && subjectRef(s) === view.ref);
    const scopeIds: string[] = [];
    const nativeModels: FicheCollecte[] = [];
    const portableModelIds = new Map<string, string>();
    for (const scope of view.scope) {
      const mapped = modelMap.get(scope.modelRef);
      const version = versionMap.get(scope.modelVersionRef);
      if (
        !mapped ||
        !version ||
        version.modelId !== mapped.id ||
        version.version !== mapped.version
      )
        throw new ConflictError("Version historique de vue non prise en charge");
      const native = await modelsRepo.findById(org, mapped.id);
      if (!native || native.version !== mapped.version)
        throw new ConflictError("Modèle de vue modifié");
      scopeIds.push(native.id);
      nativeModels.push(native);
      const declaration = spec.dependencies.models.find((m) => m.ref === scope.modelRef);
      if (declaration) portableModelIds.set(`model:${declaration.definition.key}`, native.id);
    }
    const planRemapped = remapViewPlan(view.plan, portableModelIds);
    const compiled = compileBusinessViewPlan({
      plan: planRemapped,
      catalog: buildBusinessViewCatalog(org, nativeModels),
      organizationId: org,
    });
    if (!compiled.ok) throw new ValidationError("Compilation native de vue impossible");
    const ids = [...new Set(scopeIds)];
    const created = await viewsRepo.create({
      organizationId: org,
      title: view.title,
      question: view.question,
      scope: { type: "models", ids },
      scopeHash: JSON.stringify({ type: "models", ids: [...ids].sort() }),
      dslVersion: compiled.value.dslVersion,
      plan: planRemapped,
      testVariables: planRemapped.testVariables ?? {},
      compiledSql: compiled.value.sql,
      planHash: compiled.value.planHash,
      sqlHash: compiled.value.sqlHash,
      compilerVersion: compiled.value.compilerVersion,
      visualization: view.visualization,
      visualizationSource: "table",
      modelVersions: compiled.value.modelVersions,
      status: "active",
      createdBy: actor.id,
      runtimeDefaults: planRemapped.runtimeDefaults ?? {},
      parameterContractVersion: view.parameterContractVersion ?? 1,
    });
    const definitions = (
      (planRemapped.plan as unknown as { parameters?: readonly BusinessViewParameterDefinition[] })
        .parameters ?? []
    ).map((d) => ({ ...d }));
    viewMap.set(view.ref, {
      id: created.id,
      definition: definitions as unknown as Record<string, unknown>[],
      outputColumns: compiled.value.outputColumns.map((c) => c.alias),
    });
  }
  for (const attachment of spec.attachments) {
    if (attachment.kind !== "declared")
      throw new ValidationError("Attachement externe non pris en charge");
    takeOne(
      attachment.enabled ? "create_attachment" : "preserve_attachment_disabled",
      (s) => s.kind === "attachment" && subjectRef(s) === attachment.ref,
    );
    const view = viewMap.get(attachment.viewRef);
    if (!view) throw new ConflictError("Vue d'attachement non résolue");
    const viewRow = await viewsRepo.findById(org, view.id);
    if (
      !viewRow?.parameterContractVersion ||
      !viewRow.parameterContractHash ||
      !viewRow.parameterSemanticHash
    )
      throw new ConflictError("Contrat de vue invalide");
    const definitions = ((
      viewRow.plan as unknown as { parameters?: readonly BusinessViewParameterDefinition[] } | null
    )?.parameters ?? []) as readonly BusinessViewParameterDefinition[];
    const errors = validateAttachmentConfiguration({
      definitions,
      viewColumns: businessViewOutputColumns(viewRow.plan),
      surfaces: attachment.surfaces,
      runtimeDefaults: attachment.runtimeDefaults as Record<string, unknown>,
      exposedColumns: [...attachment.exposedColumns],
      parameterBindings: [...attachment.parameterBindings],
      cacheTtlSeconds: attachment.cacheTtlSeconds,
    });
    if (errors.length > 0) throw new ValidationError(errors.join(" "));
    const created = await attachmentsRepo.upsert({
      organizationId: org,
      businessViewId: view.id,
      chatLinkId: projectId,
      enabled: attachment.enabled,
      surfaces: attachment.surfaces as BusinessViewSurface[],
      parameterBindings: attachment.parameterBindings as { parameter: string; source: string }[],
      runtimeDefaults: attachment.runtimeDefaults as Record<string, unknown>,
      exposedColumns: [...attachment.exposedColumns],
      cacheTtlSeconds: attachment.cacheTtlSeconds,
      validatedContractVersion: viewRow.parameterContractVersion,
      validatedContractHash: viewRow.parameterContractHash,
      validatedSemanticHash: viewRow.parameterSemanticHash,
      createdBy: actor.id,
    });
    attachmentMap.set(attachment.ref, created.id);
  }

  // Webhooks are created disabled through the native resolver/encryption path.
  const approvedUses = new Map<string, string>();
  for (const slot of preview.operational.secrets)
    for (const use of slot.uses) approvedUses.set(use.path, slot.ref);
  for (const [index, hook] of spec.webhooks.entries()) {
    takeOne("create_webhook_disabled", (s) => s.kind === "webhook" && subjectRef(s) === hook.ref);
    const native = resolvePortableWebhookConfig(
      hook as never,
      `/spec/webhooks/${index}`,
      projectId,
      secretValues,
      approvedUses,
    );
    if (native.enabled) throw new ConflictError("Webhook actif interdit");
    await insertWebhookEndpointInTransaction(client, org, { ...native, createdBy: actor.id });
  }
  for (const secret of spec.dependencies.secrets) {
    takeOne("defer_secret_value", (s) => s.kind === "secret" && subjectRef(s) === secret.ref);
    if (!secretValues.has(secret.ref)) throw new ValidationError("Slot secret attendu manquant");
  }

  // Bindings are published explicitly from the server plan only.
  const bindingOps = [...pending.values()].filter((op) => op.subject.kind === "binding");
  for (const operation of bindingOps) {
    pending.delete(JSON.stringify([operation.action, operation.subject]));
    const subject = operation.subject;
    if (subject.kind !== "binding") throw new ConflictError("Sujet de binding invalide");
    const template = templateMap.get(subject.ref);
    if (!template) throw new ConflictError("Template de binding non résolu");
    if (operation.action === "leave_binding_unbound") {
      const version = await templatesRepo.findVersionForOrganization(
        org,
        template.templateId,
        template.version,
      );
      const contract = version?.manifest.dataContracts?.find((c) => c.key === subject.contractKey);
      if (!contract) throw new ConflictError("Contrat de binding non résolu");
      if (contract.provider === "business_view") {
        const defaults = await attachmentsRepo.listTemplateBindings(
          org,
          template.versionId,
          subject.contractKey,
          subject.surface,
        );
        if (defaults.some((b) => b.linkId === null))
          throw new ConflictError("Défaut de binding à masquer");
      } else {
        const existing = await ficheBindingsRepo.findPublished({
          organizationId: org,
          templateVersionId: template.versionId,
          contractKey: subject.contractKey,
          linkId: null,
          surface: null,
        });
        if (existing !== null) throw new ConflictError("Défaut de binding à masquer");
      }
      continue;
    }
    if (operation.action === "mask_default_binding") {
      const version = await templatesRepo.findVersionForOrganization(
        org,
        template.templateId,
        template.version,
      );
      const contract = version?.manifest.dataContracts?.find((c) => c.key === subject.contractKey);
      if (!contract) throw new ConflictError("Contrat de binding non résolu");
      if (contract.provider === "business_view")
        throw new ValidationError("Masque de vue métier non pris en charge");
      await publishTemplateFicheBinding(
        {
          templates: templatesRepo,
          models: modelsRepo,
          fiches: ficheBindingsRepo,
          links: { findById: (tenant, id) => readChatLinkForBundle(db, tenant, id) },
        },
        actor,
        template.templateId,
        {
          version: template.version,
          contractKey: subject.contractKey,
          linkId: projectId,
          surface: subject.surface,
          mode: "disabled",
          expectedRevision: 0,
        },
      );
      continue;
    }
    if (operation.action !== "publish_binding")
      throw new ConflictError("Action de binding non prise en charge");
    const binding = spec.bindings.find(
      (b) =>
        b.templateRef === subject.ref &&
        b.surface === subject.surface &&
        b.contractKey === subject.contractKey,
    );
    if (!binding) throw new ConflictError("Binding déclaré introuvable");
    if (binding.mode === "business_view") {
      const attachmentId =
        binding.attachmentRef === undefined ? undefined : attachmentMap.get(binding.attachmentRef);
      if (!attachmentId) throw new ConflictError("Attachement de binding non résolu");
      await publishTemplateBusinessViewBinding(
        { attachments: attachmentsRepo, views: viewsRepo, templates: templatesRepo },
        actor,
        template.templateId,
        {
          version: template.version,
          contractKey: binding.contractKey,
          linkId: projectId,
          surface: binding.surface,
          attachmentId,
        },
      );
      continue;
    }
    if (binding.mode === "fiche_model") {
      const root =
        binding.modelRef === undefined ? undefined : modelMap.get(binding.modelRef as string);
      if (!root) throw new ConflictError("Modèle de binding non résolu");
      if (typeof binding.modelVersionRef === "string") {
        const version = versionMap.get(binding.modelVersionRef);
        if (!version || version.modelId !== root.id || version.version !== root.version)
          throw new ConflictError("Version historique de binding non prise en charge");
      }
      const mapped = remapMappingItem(binding.mapping, modelMap, versionMap);
      await publishTemplateFicheBinding(
        {
          templates: templatesRepo,
          models: modelsRepo,
          fiches: ficheBindingsRepo,
          links: { findById: (tenant, id) => readChatLinkForBundle(db, tenant, id) },
        },
        actor,
        template.templateId,
        {
          version: template.version,
          contractKey: binding.contractKey,
          linkId: projectId,
          surface: binding.surface,
          mode: "fiche_model",
          modelId: root.id,
          mapping: mapped,
          conditions: binding.conditions ?? [],
          maxRows: typeof binding.maxRows === "number" ? binding.maxRows : 100,
          expectedRevision: 0,
        },
      );
      continue;
    }
    throw new ValidationError("Mode de binding non pris en charge");
  }
  const storageAction = [...pending.values()].some(
    (operation) => operation.action === "recheck_storage_capacity",
  );
  const nonPackageAssets = spec.dependencies.assets.filter(
    (asset) => asset.kind !== "template_package",
  ).length;
  if (storageAction) takeOne("recheck_storage_capacity");
  else if (nonPackageAssets > 0)
    throw new ConflictError("Recontrôle de capacité de stockage de plan absent");
  if (storageAction || nonPackageAssets > 0) await assertCanStoreExact(client, org);
  if (pending.size !== 0) throw new ConflictError("Opérations de plan non matérialisées");
  return { projectId, warnings: [] };
};
