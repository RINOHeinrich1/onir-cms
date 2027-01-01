import { createHash } from "node:crypto";
import { type Actor, actorCan, organizationOf } from "@/application/actor";
import type {
  BusinessViewRecord,
  BusinessViewRepository,
} from "@/application/ports/business-view-repository";
import type {
  FicheCollecteRepository,
  FicheCollecteVersion,
} from "@/application/ports/fiche-collecte-repository";
import type { ProjectTemplateCatalogReader } from "@/application/ports/project-template-catalog-repository";
import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import { listProjectTemplateCatalog } from "@/application/use-cases/visual-templates/project-template-catalog";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import {
  framingInventoryContextFromEntries,
  type ProjectFramingInventoryContext,
} from "@/domain/project-bundle/brief-framing";
import type { ProjectTemplateCatalogEntry } from "@/domain/project-template-catalog";

const MAX_TEMPLATES = 30;
const MAX_MODELS = 20;
const MAX_VERSIONS = 10;
const MAX_VIEWS = 20;
const MAX_FIELDS = 40;
const MAX_PROMPT_DESCRIPTION = 240;
const MAX_PROMPT_MODEL_DESCRIPTION = 160;

export type ProjectAuthorizedInventoryDependencies = {
  chatViewsEnabled?: boolean;
  templates: ProjectTemplateCatalogReader;
  models: Pick<FicheCollecteRepository, "list" | "listVersions">;
  views: Pick<BusinessViewRepository, "list">;
};
export type ProjectFramingInventoryDependencies = ProjectAuthorizedInventoryDependencies;

export function projectResourceRef(
  organizationId: string,
  kind: "model" | "model_version" | "view" | "knowledge" | "media",
  nativeId: string,
): string {
  const digest = createHash("sha256")
    .update(`onir.project.resource.v1:${organizationId}:${kind}:${nativeId}`)
    .digest("hex")
    .slice(0, 16);
  return `res_${kind}_${digest}`;
}

export type ProjectAuthorizedTemplatePrompt = Readonly<{
  ref: string;
  publisherId: string;
  key: string;
  version: string;
  name: string;
  description: string;
  recommendation?: ProjectTemplateCatalogEntry["recommendation"];
  technical?: Omit<NonNullable<ProjectTemplateCatalogEntry["technical"]>, "params"> & {
    params?: NonNullable<ProjectTemplateCatalogEntry["technical"]>["params"];
  };
  knowledge: ProjectTemplateCatalogEntry["knowledge"];
  availability: ProjectTemplateCatalogEntry["availability"];
  healthStatus?: ProjectTemplateCatalogEntry["healthStatus"];
}>;
export type ProjectAuthorizedModelPrompt = Readonly<{
  ref: string;
  name: string;
  description: string;
  category: "model" | "knowledge" | "media";
  version: number;
  ownershipPolicy: "shared" | "owner" | "legacy_unknown";
  scopeMode: "global" | "restricted";
  defaultScopeMode?: "global" | "restricted" | "none";
  fields: readonly Readonly<{ name: string; label: string; type: string; required: boolean }>[];
  statuses: readonly Readonly<{ key: string; label: string }>[];
  retrieval: unknown;
  versions: readonly Readonly<{
    ref: string;
    version: number;
    fields: readonly Readonly<{ name: string; label: string; type: string; required: boolean }>[];
    retrieval: unknown;
  }>[];
}>;
export type ProjectAuthorizedViewPrompt = Readonly<{
  ref: string;
  title: string;
  status: string;
  parameterContractVersion: number | null;
}>;
export type ProjectAuthorizedKnowledgePrompt = Readonly<{
  ref: string;
  modelRef: string;
  name: string;
  description: string;
}>;
export type ProjectAuthorizedMediaPrompt = Readonly<{
  ref: string;
  modelRef: string;
  name: string;
  description: string;
  kind: "photos" | "liens";
}>;

export type ProjectAuthorizedModelResource = Readonly<{
  ref: string;
  knowledgeRef: string | null;
  mediaRef: string | null;
  model: FicheCollecte;
  versions: readonly Readonly<{
    ref: string;
    version: FicheCollecteVersion;
  }>[];
}>;
export type ProjectAuthorizedViewResource = Readonly<{
  ref: string;
  view: BusinessViewRecord;
}>;

export type ProjectAuthorizedInventory = Readonly<{
  entries: readonly ProjectTemplateCatalogEntry[];
  context: ProjectFramingInventoryContext;
  prompt: Readonly<{
    templates: readonly ProjectAuthorizedTemplatePrompt[];
    models: readonly ProjectAuthorizedModelPrompt[];
    businessViews: readonly ProjectAuthorizedViewPrompt[];
    knowledge: readonly ProjectAuthorizedKnowledgePrompt[];
    media: readonly ProjectAuthorizedMediaPrompt[];
  }>;
  resources: Readonly<{
    models: readonly ProjectAuthorizedModelResource[];
    views: readonly ProjectAuthorizedViewResource[];
  }>;
  resourceRefs: readonly string[];
  inventoryHash: string;
  summary: Readonly<{
    templates: number;
    models: number;
    businessViews: number;
    knowledge: number;
    media: number;
    truncated: boolean;
  }>;
}>;

const templateRef = (entry: ProjectTemplateCatalogEntry): string =>
  `template:${entry.publisherId}/${entry.key}@${entry.version}`;
const promptFields = (fields: FicheCollecte["fields"]) =>
  fields.slice(0, MAX_FIELDS).map((field) => ({
    name: field.name.slice(0, 80),
    label: field.label.slice(0, 160),
    type: field.type,
    required: field.required,
  }));
const promptStatuses = (statuses: FicheCollecte["statuses"]) =>
  statuses.slice(0, 20).map((status) => ({
    key: status.key.slice(0, 80),
    label: status.label.slice(0, 120),
  }));

/**
 * Inventaire autorisé en lecture seule via services natifs. Le LLM ne reçoit
 * que des références opaques et des métadonnées bornées : jamais UUID local,
 * clé native de ressource, secret, donnée privée, instruction de modèle, plan
 * SQL de vue ni package. Les définitions natives complètes restent côté serveur
 * pour être réutilisées sans réinvention ni élargissement ACL.
 */
export async function loadProjectAuthorizedInventory(
  actor: Actor,
  deps: ProjectFramingInventoryDependencies,
  useExistingResources = false,
): Promise<ProjectAuthorizedInventory> {
  const organizationId = organizationOf(actor);
  const allEntries = await listProjectTemplateCatalog(deps.templates, actor);
  const entries = [...allEntries]
    .sort((a, b) => {
      const keyA = templateRef(a);
      const keyB = templateRef(b);
      return keyA < keyB ? -1 : keyA > keyB ? 1 : 0;
    })
    .slice(0, MAX_TEMPLATES);
  const templates: ProjectAuthorizedTemplatePrompt[] = entries.map((entry) => {
    const technical = entry.technical;
    return {
      ref: templateRef(entry),
      publisherId: entry.publisherId,
      key: entry.key,
      version: entry.version,
      name: entry.name.slice(0, 120),
      description: entry.description.slice(0, MAX_PROMPT_DESCRIPTION),
      knowledge: entry.knowledge,
      availability: entry.availability,
      ...(entry.recommendation === null ? {} : { recommendation: entry.recommendation }),
      ...(entry.healthStatus === null || entry.healthStatus === "ok"
        ? {}
        : { healthStatus: entry.healthStatus }),
      ...(technical === null
        ? {}
        : {
            technical: {
              surfaces: technical.surfaces,
              capabilities: technical.capabilities,
              identificationModes: technical.identificationModes,
              contracts: technical.contracts,
              ...(technical.params.length === 0 ? {} : { params: technical.params }),
            },
          }),
    };
  });

  const models: ProjectAuthorizedModelPrompt[] = [];
  const modelResources: ProjectAuthorizedModelResource[] = [];
  let modelsTruncated = false;
  if (useExistingResources && actorCan(actor, "fiches_collecte:list")) {
    const allModels = await deps.models.list(organizationId);
    const sorted = [...allModels].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    modelsTruncated = sorted.length > MAX_MODELS;
    for (const model of sorted.slice(0, MAX_MODELS)) {
      const ref = projectResourceRef(organizationId, "model", model.id);
      const knowledgeRef =
        model.key === "connaissances"
          ? projectResourceRef(organizationId, "knowledge", model.id)
          : null;
      const mediaRef =
        model.key === "photos" || model.key === "liens"
          ? projectResourceRef(organizationId, "media", model.id)
          : null;
      const versions = (await deps.models.listVersions(organizationId, model.id))
        .slice()
        .sort((a, b) => b.version - a.version)
        .slice(0, MAX_VERSIONS)
        .map((version) => ({
          ref: projectResourceRef(organizationId, "model_version", version.id),
          version,
        }));
      modelResources.push({ ref, knowledgeRef, mediaRef, model, versions });
      const category = knowledgeRef !== null ? "knowledge" : mediaRef !== null ? "media" : "model";
      models.push({
        ref,
        name: model.label.slice(0, 120),
        description: model.description.slice(0, MAX_PROMPT_MODEL_DESCRIPTION),
        category,
        version: model.version,
        ownershipPolicy: model.ownershipPolicy ?? "shared",
        scopeMode: model.scopeMode ?? "global",
        ...(model.defaultScopeMode === undefined
          ? {}
          : { defaultScopeMode: model.defaultScopeMode }),
        fields: promptFields(model.fields),
        statuses: promptStatuses(model.statuses),
        retrieval: model.retrieval ?? null,
        versions: versions.map(({ ref: versionRef, version }) => ({
          ref: versionRef,
          version: version.version,
          fields: promptFields(version.fields),
          retrieval: model.retrieval ?? null,
        })),
      });
    }
  }

  const businessViews: ProjectAuthorizedViewPrompt[] = [];
  const viewResources: ProjectAuthorizedViewResource[] = [];
  let viewsTruncated = false;
  if (useExistingResources && actorCan(actor, "project:read")) {
    const allViews = await deps.views.list(organizationId);
    const sorted = [...allViews].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    viewsTruncated = sorted.length > MAX_VIEWS;
    for (const view of sorted.slice(0, MAX_VIEWS)) {
      const ref = projectResourceRef(organizationId, "view", view.id);
      viewResources.push({ ref, view });
      businessViews.push({
        ref,
        title: view.title.slice(0, 120),
        status: view.status,
        parameterContractVersion: view.parameterContractVersion ?? null,
      });
    }
  }

  const knowledge = modelResources
    .filter((resource) => resource.knowledgeRef !== null)
    .map((resource) => ({
      ref: resource.knowledgeRef as string,
      modelRef: resource.ref,
      name: resource.model.label.slice(0, 120),
      description: resource.model.description.slice(0, MAX_PROMPT_MODEL_DESCRIPTION),
    }));
  const media = modelResources
    .filter((resource) => resource.mediaRef !== null)
    .map((resource) => ({
      ref: resource.mediaRef as string,
      modelRef: resource.ref,
      name: resource.model.label.slice(0, 120),
      description: resource.model.description.slice(0, MAX_PROMPT_MODEL_DESCRIPTION),
      kind: resource.model.key === "photos" ? ("photos" as const) : ("liens" as const),
    }));

  const prompt = { templates, models, businessViews, knowledge, media };
  const resourceRefs = [
    ...new Set([
      ...templates.map((template) => template.ref),
      ...models.map((model) => model.ref),
      ...models.flatMap((model) => model.versions.map((version) => version.ref)),
      ...businessViews.map((view) => view.ref),
      ...knowledge.map((entry) => entry.ref),
      ...media.map((entry) => entry.ref),
    ]),
  ];
  const context = framingInventoryContextFromEntries(entries, resourceRefs);
  const inventoryHash = createHash("sha256").update(canonicalBundleJson(prompt)).digest("hex");
  return {
    entries,
    context,
    prompt,
    resources: { models: modelResources, views: viewResources },
    resourceRefs,
    inventoryHash,
    summary: {
      templates: templates.length,
      models: models.length,
      businessViews: businessViews.length,
      knowledge: knowledge.length,
      media: media.length,
      truncated:
        allEntries.length > MAX_TEMPLATES ||
        modelsTruncated ||
        viewsTruncated ||
        modelResources.some((resource) => resource.versions.length === MAX_VERSIONS),
    },
  };
}

/** Projection fournisseur distincte des faits de validation internes.
 * Le cadrage ne nécessite ni historique des champs, ni règles de recherche.
 * Le rendu sélectionné est déjà fourni séparément lors de la composition. */
export function projectPromptInventory(
  inventory: ProjectAuthorizedInventory,
  phase: "brief" | "spec",
) {
  const { templates, models, businessViews, knowledge, media } = inventory.prompt;
  // Le classement côté serveur garde tout le catalogue. N’envoyer que des
  // descripteurs entiers, sans libellés ni valeurs des paramètres.
  const visibleTemplates = [];
  let remaining = 6000;
  if (phase === "brief") {
    for (const { ref, publisherId, key, version, technical } of templates) {
      const item = {
        ref,
        publisherId,
        key,
        version,
        ...(technical && {
          technical: {
            capabilities: technical.capabilities,
            contracts: technical.contracts.map(({ key, provider, version }) => ({
              key,
              provider,
              version,
            })),
            params: technical.params?.map(({ key, type }) => ({ key, type })),
          },
        }),
      };
      const size = JSON.stringify(item).length + 1;
      if (size > remaining) continue;
      visibleTemplates.push(item);
      remaining -= size;
    }
  }
  return {
    templates: visibleTemplates,
    templatesTruncated:
      phase === "brief" &&
      (visibleTemplates.length < templates.length || inventory.summary.truncated),
    models: models.map(
      ({ ref, name, category, version, ownershipPolicy, fields, statuses, versions }) => ({
        ref,
        name,
        category,
        version,
        ownershipPolicy,
        ...(phase === "spec" && {
          fields,
          statuses,
          versions: versions.map(({ ref, version }) => ({ ref, version })),
        }),
      }),
    ),
    businessViews,
    knowledge: knowledge.map(({ ref, modelRef, name }) => ({ ref, modelRef, name })),
    media: media.map(({ ref, modelRef, name, kind }) => ({ ref, modelRef, name, kind })),
  };
}
