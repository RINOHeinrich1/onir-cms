import { createHash } from "node:crypto";
import { type Actor, actorCan, organizationOf } from "@/application/actor";
import type { BusinessViewRepository } from "@/application/ports/business-view-repository";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { ProjectTemplateCatalogReader } from "@/application/ports/project-template-catalog-repository";
import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import { listProjectTemplateCatalog } from "@/application/use-cases/visual-templates/project-template-catalog";
import {
  framingInventoryContextFromEntries,
  type ProjectFramingInventoryContext,
} from "@/domain/project-bundle/brief-framing";
import type { ProjectTemplateCatalogEntry } from "@/domain/project-template-catalog";

const MAX_TEMPLATES = 30;
const MAX_MODELS = 20;
const MAX_VIEWS = 20;
const MAX_PROMPT_DESCRIPTION = 240;
const MAX_PROMPT_MODEL_DESCRIPTION = 160;
const MAX_PROMPT_MODEL_FIELDS = 8;

export type ProjectFramingInventoryDependencies = {
  templates: ProjectTemplateCatalogReader;
  models: Pick<FicheCollecteRepository, "list">;
  views: Pick<BusinessViewRepository, "list">;
};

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
  fields: readonly { label: string; type: string }[];
}>;
export type ProjectAuthorizedViewPrompt = Readonly<{
  ref: string;
  title: string;
  status: string;
}>;

export type ProjectAuthorizedInventory = Readonly<{
  entries: readonly ProjectTemplateCatalogEntry[];
  context: ProjectFramingInventoryContext;
  prompt: Readonly<{
    templates: readonly ProjectAuthorizedTemplatePrompt[];
    models: readonly ProjectAuthorizedModelPrompt[];
    businessViews: readonly ProjectAuthorizedViewPrompt[];
  }>;
  inventoryHash: string;
  summary: Readonly<{
    templates: number;
    models: number;
    businessViews: number;
    truncated: boolean;
  }>;
}>;

const templateRef = (entry: ProjectTemplateCatalogEntry): string =>
  `template:${entry.publisherId}/${entry.key}@${entry.version}`;

/**
 * Inventaire autorisé en lecture seule via services natifs. L'IA ne reçoit que
 * des métadonnées bornées : aucun secret, aucune donnée privée de fiche, aucun
 * plan SQL de vue, aucune instruction de modèle, aucun package. Les références
 * autorisées sont dérivées de cet inventaire pour refuser toute invention.
 */
export async function loadProjectAuthorizedInventory(
  actor: Actor,
  deps: ProjectFramingInventoryDependencies,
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

  let models: ProjectAuthorizedModelPrompt[] = [];
  let modelsTruncated = false;
  if (actorCan(actor, "fiches_collecte:list")) {
    const allModels = await deps.models.list(organizationId);
    const sorted = [...allModels].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    modelsTruncated = sorted.length > MAX_MODELS;
    models = sorted.slice(0, MAX_MODELS).map((model) => ({
      ref: `model:${model.key}`,
      name: model.label.slice(0, 120),
      description: model.description.slice(0, MAX_PROMPT_MODEL_DESCRIPTION),
      fields: model.fields.slice(0, MAX_PROMPT_MODEL_FIELDS).map((field) => ({
        label: field.label.slice(0, 160),
        type: field.type,
      })),
    }));
  }

  let businessViews: ProjectAuthorizedViewPrompt[] = [];
  let viewsTruncated = false;
  if (actorCan(actor, "project:read")) {
    const allViews = await deps.views.list(organizationId);
    const sorted = [...allViews].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    viewsTruncated = sorted.length > MAX_VIEWS;
    businessViews = sorted.slice(0, MAX_VIEWS).map((view) => ({
      ref: `view:${view.id}`,
      title: view.title.slice(0, 120),
      status: view.status,
    }));
  }

  const prompt = { templates, models, businessViews };
  const resourceRefs = [
    ...new Set([
      ...templates.map((template) => template.ref),
      ...models.map((model) => model.ref),
      ...businessViews.map((view) => view.ref),
    ]),
  ];
  const context = framingInventoryContextFromEntries(entries, resourceRefs);
  const inventoryHash = createHash("sha256").update(canonicalBundleJson(prompt)).digest("hex");
  return {
    entries,
    context,
    prompt,
    inventoryHash,
    summary: {
      templates: templates.length,
      models: models.length,
      businessViews: businessViews.length,
      truncated: allEntries.length > MAX_TEMPLATES || modelsTruncated || viewsTruncated,
    },
  };
}
