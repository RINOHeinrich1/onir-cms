import type { Pool } from "pg";
import { type Actor, organizationOf } from "@/application/actor";
import { NotFoundError, ValidationError } from "@/application/errors";
import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import type {
  ProjectBundleExportOptions,
  ProjectBundleExportResult,
} from "@/application/use-cases/project-bundle/export-project-bundle";
import { pgBusinessViewRepository } from "@/infrastructure/db/business-views/business-view-repository";
import { readChatLinkForBundle } from "@/infrastructure/db/chat-link-repository";
import { pgChatbotConfigRepository } from "@/infrastructure/db/chatbot-config-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { parseProjectBundle } from "./parse-project-bundle";

type FlowRow = {
  id: string;
  actor_id: string;
  generation_hash: string | null;
  selected_template: { publisherId: string; key: string; version: string } | null;
};
type ModelScale = Record<string, unknown>;

/** Projection portable depuis l'état natif courant. La génération canonique
 * fournit le squelette portable (sécurité/versions/relations) mais toutes les
 * faits natifs courants (lien, canaux, enregistrement, profil, confidentialité,
 * modèles, sources, vues, template) sont relus et superposés ; aucune donnée
 * owner/records/session/conversation n'est exportée par défaut. */
export async function readProjectBundleExport(
  pool: Pool,
  actor: Actor,
  linkId: string,
  options: ProjectBundleExportOptions,
): Promise<ProjectBundleExportResult> {
  void options;
  const org = organizationOf(actor);
  const link = await readChatLinkForBundle(pool, org, linkId);
  if (link === null || link.organizationId !== org) throw new NotFoundError("Projet introuvable");
  const flowResult = await pool.query<FlowRow>(
    `SELECT id, actor_id, generation_hash, selected_template
       FROM project_creations
      WHERE organization_id=$1 AND project_id=$2 AND generation_hash IS NOT NULL
      ORDER BY updated_at DESC LIMIT 1`,
    [org, linkId],
  );
  const flow = flowResult.rows[0];
  if (flow === undefined)
    throw new ValidationError("Ce projet ne possède pas de génération portable exportable.");
  const generation = await pool.query<{ result: unknown }>(
    `SELECT result FROM project_spec_generations
      WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND generation_hash=$4 AND state='completed'`,
    [org, flow.actor_id, flow.id, flow.generation_hash],
  );
  const raw = generation.rows[0]?.result as
    | { bundle?: { spec?: Record<string, unknown> } }
    | undefined;
  if (raw?.bundle?.spec === undefined) throw new ValidationError("Génération portable absente");
  const spec = JSON.parse(JSON.stringify(raw.bundle.spec)) as Record<string, unknown>;
  const project = spec.project as Record<string, unknown>;
  const diagnostics: { code: string; path: string; message: string }[] = [];
  project.label = link.label;
  project.type = link.type;
  project.expiresAt = link.expiresAt;
  project.activationRequested = false;
  project.userStateEnabled = link.userStateEnabled;
  project.quotas = link.quotas
    ? {
        maxFiches: link.quotas.maxFiches,
        maxTokens: link.quotas.maxTokens,
        tokenResetMode: link.quotas.tokenResetMode,
        tokenResetDays: link.quotas.tokenResetDays,
      }
    : (project.quotas ?? null);
  const dependencies = spec.dependencies as Record<string, unknown>;
  const templates = Array.isArray(dependencies.templates)
    ? (dependencies.templates as Record<string, unknown>[])
    : [];
  const nativeChannels = link.channels;
  const specChannels = project.channels as Record<string, Record<string, unknown>>;
  const templateRef = templates[0]?.ref ?? null;
  for (const surface of ["page", "widget"] as const) {
    const native = nativeChannels?.[surface];
    const target = specChannels[surface];
    if (!native || !target) continue;
    target.enabled = native.enabled;
    target.identificationMode = native.identificationMode;
    target.templateRef = native.enabled && link.visualTemplateId !== null ? templateRef : null;
    target.privacyRef = native.enabled && link.confidentialiteId !== null ? "privacy-main" : null;
  }
  if (link.visualTemplateId !== null) {
    const template = await pool.query<{ key: string; publisher_id: string; manifest_sha: string }>(
      `SELECT t.key, t.owner_organization_id AS owner, v.version, v.manifest_sha256 AS manifest_sha,
              COALESCE(v.manifest->'publisher'->>'id','onirtech') AS publisher_id
         FROM visual_templates t JOIN visual_template_versions v ON v.template_id=t.id
        WHERE t.id=$1 AND v.version=$2`,
      [link.visualTemplateId, link.visualTemplateVersion],
    );
    const row = template.rows[0];
    if (row === undefined) throw new ValidationError("Template du projet introuvable");
    if (templates[0]) {
      templates[0].key = row.key;
      templates[0].publisherId = row.publisher_id;
      templates[0].version = link.visualTemplateVersion;
      templates[0].manifestSha256 = row.manifest_sha;
    }
  }
  if (link.identificationMode === "registered") {
    project.registration = {
      kind: "explicit",
      approvalRequired: link.registrationRequiresApproval === true,
      twoFactorRequired: link.registrationTwoFactorRequired === true,
      profileModelRef: null,
    };
    if (link.profileModelId) {
      const profile = await pool.query<{ key: string }>(
        "SELECT key FROM fiche_collectes WHERE organization_id=$1 AND id=$2",
        [org, link.profileModelId],
      );
      if (profile.rows[0] === undefined) throw new ValidationError("Modèle de profil supprimé");
      (project.registration as Record<string, unknown>).profileModelRef = profile.rows[0].key;
    }
  }
  const privacyRows = await pool.query<{
    titre: string;
    texte: string;
    lien: string;
    actif: boolean;
  }>("SELECT titre, texte, lien, actif FROM confidentialites WHERE organization_id=$1 AND id=$2", [
    org,
    link.confidentialiteId,
  ]);
  dependencies.privacyPolicies = privacyRows.rows[0]
    ? [{ ref: "privacy-main", ...privacyRows.rows[0] }]
    : [];
  if (link.confidentialiteId !== null && privacyRows.rows[0] === undefined)
    throw new ValidationError("Confidentialité du projet introuvable");
  const models = await pgFicheCollecteRepository(pool, { bypassCache: true }).list(org);
  const modelByKey = new Map(models.map((m) => [m.key, m]));
  const specModels = Array.isArray(dependencies.models)
    ? (dependencies.models as ModelScale[])
    : [];
  for (const entry of specModels) {
    const def = entry.definition as Record<string, unknown>;
    const native = modelByKey.get(String(def.key));
    if (native === undefined)
      throw new ValidationError(`Modèle « ${String(def.key)} » supprimé : export impossible`);
    def.label = native.label;
    def.description = native.description;
    def.intent = native.intent;
    def.fields = native.fields;
    def.statuses = native.statuses;
    def.renderTemplate = native.renderTemplate;
    def.instructions = native.instructions;
    def.retrieval = native.retrieval;
    entry.ownershipPolicy = native.ownershipPolicy ?? "shared";
    entry.scope =
      native.scopeMode === "restricted"
        ? { mode: "restricted", links: ["self"] }
        : { mode: "global" };
    entry.defaultScope =
      native.defaultScopeMode === "none"
        ? { mode: "none" }
        : native.defaultScopeMode === "restricted"
          ? { mode: "restricted", links: ["self"] }
          : { mode: "global" };
  }
  const config = await pgChatbotConfigRepository(pool, { bypassCache: true }).currentForLink(
    org,
    linkId,
  );
  if (config !== null) {
    const nativeSources = config.informationSources?.dataSources?.models ?? {};
    const specConfig = (project.config ?? {}) as Record<string, unknown>;
    const specInfo = (specConfig.informationSources ?? {}) as Record<string, unknown>;
    const specSources = ((specInfo.dataSources ?? {}) as Record<string, unknown>).models as
      | Record<string, Record<string, unknown>>
      | undefined;
    if (specSources) {
      const byKey = new Map(
        specModels.map((entry) => [
          String((entry.definition as Record<string, unknown>).key),
          String(entry.ref),
        ]),
      );
      const remapped: Record<string, Record<string, unknown>> = {};
      for (const [key, value] of Object.entries(nativeSources)) {
        const portableRef = byKey.get(key);
        if (portableRef === undefined) {
          diagnostics.push({
            code: "source_model_omitted",
            path: `/source/${key}`,
            message: "Source modèle absente du contrat portable",
          });
          continue;
        }
        remapped[portableRef] = value as Record<string, unknown>;
      }
      specSources
        ? (specInfo.dataSources = {
            ...(specInfo.dataSources as Record<string, unknown>),
            models: remapped,
          })
        : undefined;
      specConfig.informationSources = specInfo;
    }
  }
  const nativeViews = await pgBusinessViewRepository(pool).list(org);
  const specViews = Array.isArray(spec.businessViews)
    ? (spec.businessViews as Record<string, unknown>[])
    : [];
  for (const view of specViews) {
    const native = nativeViews.find((candidate) => candidate.title === view.title);
    if (native && native.plan !== null) {
      view.plan = native.plan;
      view.testVariables = native.testVariables ?? {};
      view.visualization = native.visualization ?? null;
      view.parameterContractVersion =
        native.parameterContractVersion ?? view.parameterContractVersion;
    }
  }
  spec.records = [];
  spec.project = project;
  const report = {
    complete: false,
    warnings: [],
    omissions: [
      {
        code: "records_not_exported",
        path: "/records",
        message: "Données métier/owner non exportées par défaut.",
      },
    ],
  } as unknown as Record<string, unknown>;
  spec.exportReport = report;
  const bundle = { format: "onir.project-bundle", formatVersion: 1, spec };
  const text = JSON.stringify(bundle);
  const parsed = parseProjectBundle(text);
  if (!parsed.ok)
    throw new ValidationError(
      "Le projet contient une capacité non représentable dans le contrat portable.",
    );
  // Ensure stable canonical round-trip bytes.
  const canonical = JSON.stringify(JSON.parse(canonicalBundleJson(bundle)));
  return { text: canonical, format: "onir.project-bundle", formatVersion: 1, diagnostics };
}
