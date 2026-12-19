import type { Pool, PoolClient } from "pg";
import { ValidationError } from "@/application/errors";
import type {
  ChatbotProvisioningRepository,
  ProvisionChatbotInput,
  ProvisionChatbotResult,
} from "@/application/ports/chatbot-provisioning-repository";
import { defaultStatusKeyFor } from "@/application/use-cases/fiche/manage-fiche-status";
import { resolveModelDefinition } from "@/application/use-cases/fiche/manage-fiches";
import { validateDataResources } from "@/application/use-cases/fiches/resources/validate-data-resources";
import { type ChatLinkChannels, legacyChannelFields } from "@/domain/entities/chat";
import {
  DEFAULT_CHATBOT_COLLECTION_MODE,
  DEFAULT_CHATBOT_REPLY_MAX_TOKENS,
  defaultChatbotFallback,
} from "@/domain/entities/chatbot-config";
import { parseChatbotInformationSources } from "@/domain/entities/chatbot-information";
import { defaultSearchToolConfig } from "@/domain/fiche-search-tool-config";
import { validateTemplateData } from "@/domain/validate-template-data";
import { rethrowOrganizationChatbotLimit } from "./chatbot-limit";
import { readFicheModelByKey } from "./fiche-collecte-repository";
import { insertFicheInTransaction } from "./fiche-repository";

type LinkRow = { id: string };
type ConfigRow = { id: string };

async function insertChannels(
  client: PoolClient,
  linkId: string,
  channels: ChatLinkChannels,
): Promise<void> {
  for (const channel of [channels.page, channels.widget]) {
    await client.query(
      `INSERT INTO chat_link_channels
         (link_id, channel, enabled, identification_mode, confidentialite_id,
          visual_template_id, visual_template_version, visual_template_config,
          visual_template_params, channel_config)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        linkId,
        channel.channel,
        channel.enabled,
        channel.identificationMode,
        channel.confidentialiteId,
        channel.visualTemplateId,
        channel.visualTemplateVersion,
        JSON.stringify(channel.visualTemplateConfig),
        JSON.stringify(channel.visualTemplateParams),
        JSON.stringify(channel.channel === "widget" ? channel.widgetConfig : {}),
      ],
    );
  }
}

async function insertLink(
  client: PoolClient,
  input: Pick<ProvisionChatbotInput, "organizationId" | "link">,
  channels: ChatLinkChannels,
  importedId?: string,
): Promise<string> {
  const summary = legacyChannelFields(channels);
  const { rows } = await client.query<LinkRow>(
    `INSERT INTO chat_links
       (organization_id, token_hash, token_enc, label, type, surface,
        identification_mode, app_user_id, created_by, expires_at, sources,
        confidentialite_id, user_state_enabled, visual_template_id,
        visual_template_version, visual_template_config, visual_template_params,
        widget_config, ai_provider_id, ai_model, max_fiches, max_tokens,
        token_reset_mode, token_reset_days, id, actif)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
             $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, COALESCE($25::uuid, gen_random_uuid()), $26)
     RETURNING id`,
    [
      input.organizationId,
      input.link.tokenHash,
      input.link.tokenEnc,
      input.link.label,
      input.link.type,
      summary.surface,
      summary.identificationMode,
      input.link.appUserId,
      input.link.createdBy,
      input.link.expiresAt,
      JSON.stringify(input.link.sources),
      summary.confidentialiteId,
      input.link.userStateEnabled,
      summary.visualTemplateId,
      summary.visualTemplateVersion,
      JSON.stringify(summary.visualTemplateConfig),
      JSON.stringify(summary.visualTemplateParams),
      JSON.stringify(summary.widgetConfig),
      input.link.aiProviderId ?? null,
      input.link.aiModel ?? null,
      input.link.maxFiches ?? null,
      input.link.maxTokens ?? null,
      input.link.tokenResetMode ?? "manual",
      input.link.tokenResetMode === "duration" ? (input.link.tokenResetDays ?? null) : null,
      importedId ?? null,
      importedId === undefined,
    ],
  );
  const row = rows[0];
  if (row === undefined) throw new Error("Échec de création du lien");
  return row.id;
}

async function insertConfig(
  client: PoolClient,
  organizationId: string,
  linkId: string,
  input: ProvisionChatbotInput,
  idsByModel: Map<string, string[]>,
): Promise<void> {
  const legacyModel =
    input.config.informationSources?.dataSources === undefined
      ? input.legacySelectionModelKey
      : undefined;
  const legacyIds = legacyModel === undefined ? [] : (idsByModel.get(legacyModel) ?? []);
  const information = input.config.informationSources;
  const dataSources = information?.dataSources;
  const models = dataSources === undefined ? undefined : { ...dataSources.models };
  if (models !== undefined) {
    for (const [key, ids] of idsByModel) {
      const source = models[key];
      if (source?.enabled && source.mode === "selected") {
        models[key] = { ...source, ficheIds: [...new Set([...source.ficheIds, ...ids])] };
      }
    }
  }
  const effectiveInformation =
    information === undefined
      ? undefined
      : {
          ...information,
          ...(models === undefined ? {} : { dataSources: { models } }),
          ...(legacyModel !== undefined && information.connaissances.selection.mode === "selected"
            ? {
                connaissances: {
                  ...information.connaissances,
                  selection: {
                    ...information.connaissances.selection,
                    ids: [
                      ...new Set([
                        ...information.connaissances.selection.ids.filter(
                          (id) => !id.startsWith("staged-") && !id.startsWith("pending-"),
                        ),
                        ...legacyIds,
                      ]),
                    ],
                  },
                },
              }
            : {}),
        };
  const { rows } = await client.query<ConfigRow>(
    `INSERT INTO chatbot_configs
       (organization_id, chat_link_id, version, system_prompt, simple_settings,
        fiche_definitions, data_selection, fallback, collection_mode, search_tool, mission,
        information_sources, reply_max_tokens, created_by)
     VALUES ($1, $2, 1, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     RETURNING id`,
    [
      organizationId,
      linkId,
      input.config.systemPrompt,
      JSON.stringify({ ...input.config.simple, behaviorMode: input.config.behaviorMode }),
      JSON.stringify(input.config.fiches),
      JSON.stringify(
        legacyModel !== undefined
          ? {
              ...input.config.dataSelection,
              mode: "selected" as const,
              connaissanceIds: [
                ...input.config.dataSelection.connaissanceIds.filter(
                  (id) => !id.startsWith("staged-") && !id.startsWith("pending-"),
                ),
                ...legacyIds,
              ].filter((id, index, all) => all.indexOf(id) === index),
              mediaIds: input.config.dataSelection.mediaIds,
            }
          : input.config.dataSelection,
      ),
      JSON.stringify(input.config.fallback ?? defaultChatbotFallback()),
      input.config.collectionMode ?? DEFAULT_CHATBOT_COLLECTION_MODE,
      JSON.stringify(input.config.searchTool ?? defaultSearchToolConfig()),
      input.config.mission ?? null,
      effectiveInformation === undefined ? null : JSON.stringify(effectiveInformation),
      input.config.replyMaxTokens ?? DEFAULT_CHATBOT_REPLY_MAX_TOKENS,
      input.createdBy,
    ],
  );
  const row = rows[0];
  if (row === undefined) throw new Error("Échec de création de la configuration");
  await client.query(
    "UPDATE chat_links SET current_config_id = $1 WHERE organization_id = $2 AND id = $3",
    [row.id, organizationId, linkId],
  );
}

/** Insertion par modèle, sans SQL spécialisé par catégorie métier. */
async function insertRecords(
  client: PoolClient,
  organizationId: string,
  linkId: string,
  input: ProvisionChatbotInput,
): Promise<ProvisionChatbotResult["records"] & { idsByModel: Map<string, string[]> }> {
  const idsByModel = new Map<string, string[]>();
  const skipped: string[] = [];
  let created = 0;
  for (const item of input.records) {
    const model = await readFicheModelByKey(client, organizationId, item.modelKey);
    if (model === null) throw new ValidationError(`Modèle de fiche introuvable (${item.modelKey})`);
    const definition = await resolveModelDefinition(
      { findByKey: (org, key) => readFicheModelByKey(client, org, key) },
      organizationId,
      model,
    );
    const validated = validateTemplateData(definition, item.data, {}, true);
    if (!validated.ok) throw new ValidationError(validated.errors.join(" ; "));
    await validateDataResources(definition, validated.value, organizationId, undefined);
    if (item.deduplicateBy !== undefined) {
      const name = item.deduplicateBy;
      const field = definition.fields.find((entry) => entry.name === name);
      const value = validated.value[name];
      if (
        field === undefined ||
        (field.type !== "text" && field.type !== "textarea") ||
        typeof value !== "string"
      )
        throw new ValidationError("Champ de rapprochement invalide");
      const existing = await client.query(
        `SELECT 1 FROM fiches WHERE organization_id = $1 AND fiche_collecte_id = $2 AND lower(data->>$3::text) = lower($4::text) AND NOT archivee LIMIT 1`,
        [organizationId, model.id, name, value],
      );
      if (existing.rowCount) {
        skipped.push(value);
        continue;
      }
    }
    const fiche = await insertFicheInTransaction(client, organizationId, {
      conversationId: null,
      appUserId: null,
      createdBy: input.createdBy,
      ficheCollecteId: model.id,
      ficheKey: model.key,
      definition,
      data:
        item.legacyOrigin !== undefined &&
        !definition.fields.some((field) => field.name === "origin")
          ? { ...validated.value, origin: item.legacyOrigin }
          : validated.value,
      scopeMode: "restricted",
      chatLinkIds: [linkId],
      qualificationStatusKey: defaultStatusKeyFor(definition),
    });
    idsByModel.set(model.key, [...(idsByModel.get(model.key) ?? []), fiche.id]);
    created++;
  }
  return { created, skipped: [...new Set(skipped)], idsByModel };
}

/** Bundle-only transaction primitives. No independent transaction or implicit record selection. */
export async function insertBundleLinkInTransaction(
  client: PoolClient,
  input: Pick<ProvisionChatbotInput, "organizationId" | "link">,
  linkId: string,
): Promise<string> {
  if (!input.link.channels) throw new ValidationError("Canaux du bundle manquants");
  const created = await insertLink(client, input, input.link.channels, linkId);
  if (created !== linkId) throw new Error("Identifiant de chatbot inattendu");
  await insertChannels(client, created, input.link.channels);
  return created;
}

export async function insertBundleConfigInTransaction(
  client: PoolClient,
  input: ProvisionChatbotInput,
  linkId: string,
): Promise<void> {
  await insertConfig(client, input.organizationId, linkId, input, new Map());
}

export function pgChatbotProvisioningRepository(pool: Pool): ChatbotProvisioningRepository {
  return {
    async create(input: ProvisionChatbotInput): Promise<ProvisionChatbotResult> {
      const models = input.config.informationSources?.dataSources?.models;
      if (
        models === undefined ||
        models === null ||
        typeof models !== "object" ||
        Array.isArray(models)
      ) {
        throw new ValidationError(
          "La configuration doit utiliser informationSources.dataSources.models (conversion 08.A requise)",
        );
      }
      const information = parseChatbotInformationSources(input.config.informationSources);
      if (!information.ok) throw new ValidationError(information.errors.join(" ; "));
      input = { ...input, config: { ...input.config, informationSources: information.value } };
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id', $1, true)", [
          input.organizationId,
        ]);
        const channels = input.link.channels;
        if (channels === undefined) throw new Error("Canaux du lien manquants");
        const linkId = await insertLink(client, input, channels);
        await insertChannels(client, linkId, channels);
        const { idsByModel, ...records } = await insertRecords(
          client,
          input.organizationId,
          linkId,
          input,
        );
        await insertConfig(client, input.organizationId, linkId, input, idsByModel);
        await client.query("COMMIT");
        return { linkId, records };
      } catch (error) {
        await client.query("ROLLBACK");
        rethrowOrganizationChatbotLimit(error);
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
