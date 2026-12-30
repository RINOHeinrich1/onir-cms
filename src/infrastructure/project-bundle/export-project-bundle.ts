import type { Pool } from "pg";
import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { NotFoundError, ValidationError } from "@/application/errors";
import { exportLinkDependencies } from "@/application/use-cases/chatbot-bundle/export-link-dependencies";
import { exportTemplateBindings } from "@/application/use-cases/chatbot-bundle/export-template-bindings";
import type {
  ProjectBundleExportOptions,
  ProjectBundleExportResult,
} from "@/application/use-cases/project-bundle/export-project-bundle";
import { portableBusinessViewPlan } from "@/domain/business-views/portable-plan";
import { channelsForLink, DEFAULT_CHAT_LINK_QUOTA, parseLinkSources } from "@/domain/entities/chat";
import { defaultChatbotInformationSources } from "@/domain/entities/chatbot-information";
import { bundleViews } from "@/infrastructure/chatbot-bundle/business-view-policy";
import { presentationAssetReader } from "@/infrastructure/chatbot-bundle/read-presentation-asset";
import { recordAssetReader } from "@/infrastructure/chatbot-bundle/read-record-asset";
import { withBundleReadSnapshot } from "@/infrastructure/chatbot-bundle/read-snapshot";
import { templatePackageReader } from "@/infrastructure/chatbot-bundle/read-template-package";
import { packageManifestDigest } from "@/infrastructure/chatbot-bundle/verify-template-package";
import { pgAiProviderModelRepository } from "@/infrastructure/db/ai-model-repository";
import { pgAiProviderRepository } from "@/infrastructure/db/ai-provider-repository";
import { readChatLinkForBundle } from "@/infrastructure/db/chat-link-repository";
import { pgChatbotConfigRepository } from "@/infrastructure/db/chatbot-config-repository";
import { pgConfidentialiteRepository } from "@/infrastructure/db/confidentialite-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { bundleRecordReader } from "@/infrastructure/db/fiche-repository";
import { pgFicheResourceRepository } from "@/infrastructure/db/fiche-resource-repository";
import { pgTemplateFicheBindingRepository } from "@/infrastructure/db/template-fiche-data-repository";
import { pgVisualTemplateRepository } from "@/infrastructure/db/visual-template-repository";
import { pgWebhookEndpointRepository } from "@/infrastructure/db/webhook-endpoint-repository";
import { mediaStorage } from "@/infrastructure/storage";
import { parseProjectBundle } from "./parse-project-bundle";
import { createProjectArchiveCapture } from "./project-archive";

/** Projection portable depuis le graphe natif courant, dans un snapshot
 * REPEATABLE READ READ ONLY tenant (aucune dépendance aux tables R2). */
export async function readProjectBundleExport(
  pool: Pool,
  actor: Actor,
  linkId: string,
  options: ProjectBundleExportOptions,
): Promise<ProjectBundleExportResult> {
  const org = organizationOf(actor);
  assertCan(actor, "links:export");
  assertCan(actor, "links:list");
  assertCan(actor, "project:read");
  assertCan(actor, "fiches_collecte:read");
  const includeRecords = options.includeRecords === true;
  const includeAssets = options.includeAssets === true;
  const includeRecordAssets = options.includeRecordAssets === true;
  const includeTemplatePackages = options.includeTemplatePackages === true;
  const includeAiPreference = options.includeAiPreference !== false;
  const includeWebhooks = options.includeWebhooks !== false;
  const transport = options.transport === "archive" ? "archive" : "json";
  const selections = options.selections ?? [];
  if (includeRecordAssets && !includeRecords)
    throw new ValidationError("Options d'export projet invalides");
  if (includeTemplatePackages && transport !== "archive")
    throw new ValidationError("Les packages de template exigent une archive ZIP");
  if (!includeRecords && selections.length > 0)
    throw new ValidationError("Options d'export projet invalides");
  if (includeRecords) assertCan(actor, "links:export_data");
  if (includeAssets) assertCan(actor, "links:update");
  if (includeTemplatePackages) assertCan(actor, "visualtemplates:read");
  return withBundleReadSnapshot(pool, org, async (db) => {
    const link = await readChatLinkForBundle(db, org, linkId);
    if (link === null || link.organizationId !== org) throw new NotFoundError("Projet introuvable");
    const config = await pgChatbotConfigRepository(db, { bypassCache: true }).currentForLink(
      org,
      linkId,
    );
    if (config === null || config.chatLinkId !== linkId)
      throw new ValidationError("Configuration courante absente");
    const storage =
      includeAssets || includeRecordAssets || includeTemplatePackages ? mediaStorage(org) : null;
    const capture = transport === "archive" ? createProjectArchiveCapture() : undefined;
    const templates = pgVisualTemplateRepository(db);
    const models = pgFicheCollecteRepository(db, { bypassCache: true });
    const privacy = pgConfidentialiteRepository(db);
    const projection = await exportLinkDependencies(
      {
        templates,
        privacy,
        aiProviders: pgAiProviderRepository(db),
        aiModels: pgAiProviderModelRepository(db),
        webhooks: pgWebhookEndpointRepository(db),
        ...(includeAssets && storage !== null
          ? { presentationAssets: presentationAssetReader(db, storage, capture?.capture) }
          : {}),
        ...(includeTemplatePackages && storage !== null
          ? {
              templatePackages: templatePackageReader(
                templates,
                storage,
                capture?.capture ?? (() => undefined),
              ),
            }
          : {}),
      },
      actor,
      link,
      {
        includeAiPreference,
        includeWebhooks,
        includeAssets,
        includeTemplatePackages,
      },
      { allowRegistered: true },
    );
    const channels = channelsForLink(link);
    // A project may use different versions on page and widget. Historical
    // publications on another version must never be rebound to the current one.
    const activeVersion = async (surface: "page" | "widget") => {
      const c = channels[surface];
      if (c.visualTemplateId === null || c.visualTemplateVersion === null) return null;
      const version = await templates.findVersionForOrganization(
        org,
        c.visualTemplateId,
        c.visualTemplateVersion,
      );
      if (!version) throw new ValidationError("Version de modèle visuel absente");
      return version;
    };
    const versions = { page: await activeVersion("page"), widget: await activeVersion("widget") };
    const extraModels: { modelId: string; modelVersion: number }[] = [];
    if (link.profileModelId) {
      const profile = await models.findById(org, link.profileModelId);
      if (!profile) throw new ValidationError("Modèle de profil supprimé");
      extraModels.push({ modelId: profile.id, modelVersion: profile.version });
    }
    const viewRows = await db.query<{
      view_id: string;
      title: string;
      question: string;
      plan: unknown;
      scope: unknown;
      view_defaults: unknown;
      current_contract: boolean;
      runtime_defaults: unknown;
      visualization: unknown;
      parameter_contract_version: number | null;
      attachment_id: string;
      enabled: boolean;
      surfaces: string[];
      parameter_bindings: unknown;
      exposed_columns: string[];
      cache_ttl_seconds: number;
      contract_key: string | null;
      surface: "page" | "widget" | null;
    }>(
      `SELECT v.id AS view_id, v.title, v.question, v.plan, v.scope,
              v.runtime_defaults AS view_defaults, a.runtime_defaults,
              (a.validated_contract_version=v.parameter_contract_version AND
               a.validated_contract_hash=v.parameter_contract_hash AND
               a.validated_semantic_hash=v.parameter_semantic_hash) AS current_contract, v.visualization, v.parameter_contract_version,
              a.id AS attachment_id, a.enabled, a.surfaces, a.parameter_bindings,
              a.exposed_columns, a.cache_ttl_seconds, b.contract_key, b.surface
         FROM business_view_attachments a
         JOIN business_views v ON v.id=a.business_view_id AND v.organization_id=a.organization_id
         LEFT JOIN template_business_view_bindings b ON b.attachment_id=a.id
          AND b.organization_id=a.organization_id AND b.link_id=a.chat_link_id
          AND b.published_at IS NOT NULL
          AND ((b.surface='page' AND b.template_version_id=$3::uuid)
            OR (b.surface='widget' AND b.template_version_id=$4::uuid))
        WHERE a.organization_id=$1 AND a.chat_link_id=$2 AND v.status='active'
          AND (b.id IS NOT NULL OR 'chat'=ANY(a.surfaces))
        ORDER BY v.id, b.surface, b.contract_key`,
      [org, linkId, versions.page?.id ?? null, versions.widget?.id ?? null],
    );
    const allModels = await models.list(org);
    for (const row of viewRows.rows) {
      if (row.enabled && !row.current_contract)
        throw new ValidationError("Vue métier à revalider avant export");
      const scope = row.scope as { type?: string; ids?: string[] } | null;
      if (scope?.type !== "models" || !Array.isArray(scope.ids))
        throw new ValidationError("Périmètre de vue non portable");
      for (const id of scope.ids) {
        const found = allModels.find((m) => m.id === id);
        if (!found) throw new ValidationError("Modèle de vue supprimé");
        extraModels.push({ modelId: found.id, modelVersion: found.version });
      }
    }
    const composed = await exportTemplateBindings(
      {
        templates,
        fiches: pgTemplateFicheBindingRepository(db),
        businessViews: bundleViews(db),
        models,
      },
      actor,
      link,
      config,
      projection,
      includeRecords
        ? {
            reader: bundleRecordReader(db),
            options: {
              includeRecords: true,
              includeRecordAssets,
              selections,
            },
            ...(includeRecordAssets && storage !== null
              ? {
                  assets: recordAssetReader(
                    {
                      registry: pgFicheResourceRepository(db),
                      storage,
                    },
                    capture?.capture,
                  ),
                }
              : {}),
          }
        : undefined,
      { allowOwner: true, extraModels },
    );
    const graph = composed.graph;
    const bindings: Record<string, unknown>[] = composed.bindings
      .filter((binding) => binding.mode !== "business_view")
      .map((binding) => binding as Record<string, unknown>);
    const businessViews: Record<string, unknown>[] = [];
    const attachments: Record<string, unknown>[] = [];
    const seenAttachment = new Map<string, string>();
    const seenView = new Map<string, string>();
    for (const row of viewRows.rows) {
      const scope = row.scope as { ids: string[] };
      const scopeModels = scope.ids.map((id) => {
        const model = allModels.find((m) => m.id === id);
        if (!model) throw new ValidationError("Modèle de vue supprimé");
        return {
          id: model.id,
          key: model.key,
          ownership_policy:
            model.ownershipPolicy === "owner" ? ("owner" as const) : ("shared" as const),
        };
      });
      const portablePlan = portableBusinessViewPlan(row.plan, scopeModels);
      if (portablePlan === null) throw new ValidationError("Plan de vue non portable");
      let viewRef = seenView.get(row.view_id);
      if (viewRef === undefined) {
        viewRef = `view-${businessViews.length + 1}`;
        seenView.set(row.view_id, viewRef);
        businessViews.push({
          ref: viewRef,
          title: row.title,
          question: row.question,
          scope: portablePlan.models.map((m) => {
            const current = allModels.find((model) => model.key === m.key);
            const version = graph.modelVersions.find(
              (v) => v.modelRef === m.key && v.sourceVersion === current?.version,
            );
            if (!version) throw new ValidationError("Version de modèle de vue absente");
            return { modelRef: m.key, modelVersionRef: version.ref };
          }),
          parameterContractVersion: row.parameter_contract_version ?? 1,
          plan: {
            ...(portablePlan.plan as Record<string, unknown>),
            runtimeDefaults: row.view_defaults ?? {},
          },
          visualization: row.visualization ?? null,
        });
      }
      let attachmentRef = seenAttachment.get(row.attachment_id);
      if (attachmentRef === undefined) {
        attachmentRef = `attachment-${attachments.length + 1}`;
        seenAttachment.set(row.attachment_id, attachmentRef);
        attachments.push({
          ref: attachmentRef,
          kind: "declared",
          viewRef,
          enabled: row.enabled,
          surfaces: row.surfaces,
          parameterBindings: row.parameter_bindings ?? [],
          runtimeDefaults: row.runtime_defaults ?? {},
          exposedColumns: row.exposed_columns ?? [],
          cacheTtlSeconds: row.cache_ttl_seconds,
        });
      }
      // Chat consumes the attachment directly, without a template binding.
      if (row.surface === null || row.contract_key === null) continue;
      const channelProjection = projection.chatbot.channels[row.surface];
      if (!channelProjection || channelProjection.templateRef === null)
        throw new ValidationError("Template de binding de vue absent");
      bindings.push({
        mode: "business_view",
        surface: row.surface,
        templateRef: channelProjection.templateRef,
        contractKey: row.contract_key,
        attachmentRef,
      });
    }
    const templateDeps: Record<string, unknown>[] = [];
    for (const template of projection.templates) {
      const surface =
        projection.chatbot.channels.page.templateRef === template.ref
          ? "page"
          : projection.chatbot.channels.widget.templateRef === template.ref
            ? "widget"
            : null;
      if (surface === null) throw new ValidationError("Template du projet introuvable");
      const version = versions[surface];
      if (version === null) throw new ValidationError("Template du projet introuvable");
      templateDeps.push({
        ref: template.ref,
        publisherId: template.publisherId,
        key: template.key,
        version: template.version,
        manifestSha256: packageManifestDigest(version.manifest),
        ...(template.packageAssetRef === undefined
          ? {}
          : { packageAssetRef: template.packageAssetRef }),
      });
    }
    let profileModelRef: string | null = null;
    if (link.profileModelId) {
      const profile = allModels.find((m) => m.id === link.profileModelId);
      if (!profile) throw new ValidationError("Modèle de profil supprimé");
      profileModelRef = profile.key;
    }
    const projectChannels = {
      page: {
        ...projection.chatbot.channels.page,
        templateRef: projection.chatbot.channels.page.templateRef,
      },
      widget: {
        ...projection.chatbot.channels.widget,
        templateRef: projection.chatbot.channels.widget.templateRef,
      },
    };
    const quota = link.quotas ?? DEFAULT_CHAT_LINK_QUOTA;
    const info = config.informationSources ?? defaultChatbotInformationSources();
    if (
      info.connaissances.selection.ids.length > 0 ||
      info.medias.selection.ids.length > 0 ||
      (info.modelSources !== undefined && info.modelSources !== null)
    )
      throw new ValidationError("Sélection de sources historiques non portable");
    const modelRefByKey = new Map(graph.models.map((m) => [m.definition.key, m.ref]));
    const fichesModelRefs = info.fiches.ficheTypes.map((key) => {
      const ref = modelRefByKey.get(key);
      if (!ref) throw new ValidationError("Modèle de source historique absent du projet");
      return ref;
    });
    const legacySources = {
      kind: "explicit",
      flags: parseLinkSources(link.sources),
      fiches: {
        enabled: info.fiches.enabled,
        modelRefs: fichesModelRefs,
        statusMode: info.fiches.statusMode,
        fixedStatusKeys: info.fiches.fixedStatusKeys,
        sortMode: info.fiches.sortMode,
        label: info.fiches.label,
        usageHint: info.fiches.usageHint,
        matchMode: info.fiches.matchMode,
      },
      connaissances: {
        enabled: info.connaissances.enabled,
        selection: { mode: info.connaissances.selection.mode, refs: [] },
        maxEntries: info.connaissances.maxEntries,
      },
      medias: {
        enabled: info.medias.enabled,
        types: info.medias.types,
        selection: { mode: info.medias.selection.mode, refs: [] },
        access: info.medias.access,
        maxResults: info.medias.maxResults,
      },
      modelSources: null,
    };
    const assets = [...projection.assets, ...composed.assets];
    const spec = {
      specVersion: 1,
      metadata: { name: link.label, description: "Projet exporté", language: "fr" },
      project: {
        label: link.label,
        type: link.type,
        orientation: null,
        activationRequested: false,
        expiresAt: link.expiresAt,
        quotas: {
          maxFiches: quota.maxFiches,
          maxTokens: quota.maxTokens,
          tokenResetMode: quota.tokenResetMode,
          tokenResetDays: quota.tokenResetDays,
        },
        ai: projection.chatbot.ai,
        userStateEnabled: link.userStateEnabled,
        channels: projectChannels,
        registration: {
          kind: "explicit",
          approvalRequired: link.registrationRequiresApproval === true,
          twoFactorRequired: link.registrationTwoFactorRequired === true,
          profileModelRef,
        },
        legacySources,
        config: {
          ...graph.config,
          fiches: graph.config.fiches,
        },
      },
      dependencies: {
        templates: templateDeps,
        models: graph.models,
        modelVersions: graph.modelVersions,
        privacyPolicies: projection.privacyPolicies,
        assets,
        recordReferences: graph.recordReferences,
        secrets: projection.secrets,
        sourceResources: [],
      },
      records: composed.records,
      bindings,
      webhooks: projection.webhooks,
      businessViews,
      attachments,
    };
    const bundle = { format: "onir.project-bundle", formatVersion: 1, spec };
    const text = JSON.stringify(bundle);
    const checked = parseProjectBundle(text);
    if (!checked.ok)
      throw new ValidationError(
        "Le projet contient une capacité non représentable dans le contrat portable: " +
          checked.issues.map((issue) => `${issue.code}@${issue.path}`).join(","),
      );
    const diagnostics = [...projection.warnings, ...projection.omissions, ...graph.warnings].map(
      (entry) => ({ code: entry.code, path: entry.path, message: entry.message }),
    );
    if (!includeRecords)
      diagnostics.push({
        code: "records_not_requested",
        path: "/spec/records",
        message: "Données métier non demandées ; aucune lecture de fiche effectuée.",
      });
    if (projection.templates.length > 0 && !includeTemplatePackages)
      diagnostics.push({
        code: "template_packages_not_included",
        path: "/spec/dependencies/templates",
        message:
          "Versions exactes des templates à installer dans l'organisation cible si absentes (packages non inclus).",
      });
    const output =
      capture === undefined
        ? { text, archive: undefined, archiveDigest: undefined }
        : capture.assemble(text);
    return {
      text: output.text,
      format: "onir.project-bundle" as const,
      formatVersion: 1 as const,
      diagnostics:
        output.archive === undefined
          ? diagnostics
          : diagnostics.filter(
              (entry) =>
                entry.code !== "presentation_assets_required" &&
                entry.code !== "record_assets_required",
            ),
      ...(output.archive === undefined
        ? {}
        : { archive: output.archive, archiveDigest: output.archiveDigest }),
      recordCount: composed.records.length,
      assetCount: assets.length,
    };
  });
}
