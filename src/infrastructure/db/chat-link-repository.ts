import type { Pool, PoolClient } from "pg";
import type {
  AiTokenUsageInput,
  ChatLinkRepository,
  CreateChatLinkInput,
  RecentChatLink,
} from "@/application/ports/chat-link-repository";
import {
  type ActiveLinkIdentificationMode,
  type ChatLink,
  type ChatLinkChannel,
  type ChatLinkChannels,
  type ChatLinkQuota,
  type ChatLinkSources,
  type ChatLinkSurface,
  type ChatLinkType,
  isChatLinkSurface,
  isChatLinkType,
  type LinkProjectOrientation,
  legacyChannelFields,
  parseLinkProjectOrientation,
  parseLinkSources,
  parseTokenResetMode,
  parseVisualTemplateConfig,
  parseVisualTemplateParams,
  parseWidgetConfig,
  type TokenResetMode,
} from "@/domain/entities/chat";
import {
  type LinkFicheCollectionBinding,
  parseLinkFicheCollectionBinding,
} from "@/domain/fiche-collection-binding";
import type { TemplateParamValues } from "@/domain/template-params";
import { rethrowOrganizationChatbotLimit } from "./chatbot-limit";

type ChatLinkRow = {
  id: string;
  organization_id: string;
  label: string;
  type: string;
  surface: string;
  identification_mode: ActiveLinkIdentificationMode;
  registration_requires_approval: boolean;
  registration_two_factor_required: boolean;
  profile_model_id: string | null;
  app_user_id: string | null;
  created_by: string | null;
  actif: boolean;
  expires_at: Date | null;
  current_config_id: string | null;
  sources: unknown;
  confidentialite_id: string | null;
  user_state_enabled: boolean;
  visual_template_id: string | null;
  visual_template_version: string | null;
  visual_template_config: unknown;
  visual_template_params: unknown;
  widget_config: unknown;
  project_orientation: string | null;
  collection_binding: unknown;
  ai_enabled: boolean;
  ai_provider_id: string | null;
  ai_model: string | null;
  visit_count: number;
  last_visit_at: Date | null;
  max_fiches: number | null;
  max_tokens: string | null;
  token_reset_mode: string;
  token_reset_days: number | null;
  tokens_used: string;
  token_period_started_at: Date;
  fiches_generated: number;
  created_at: Date;
};

type ChannelRow = {
  link_id: string;
  channel: string;
  enabled: boolean;
  identification_mode: ActiveLinkIdentificationMode;
  confidentialite_id: string | null;
  visual_template_id: string | null;
  visual_template_version: string | null;
  visual_template_config: unknown;
  visual_template_params: unknown;
  channel_config: unknown;
};

const COLUMNS =
  "id, organization_id, label, type, surface, identification_mode, registration_requires_approval, registration_two_factor_required, profile_model_id, app_user_id, created_by, actif, expires_at, current_config_id, sources, confidentialite_id, user_state_enabled, visual_template_id, visual_template_version, visual_template_config, visual_template_params, widget_config, project_orientation, collection_binding, ai_enabled, ai_provider_id, ai_model, visit_count, last_visit_at, max_fiches, max_tokens, token_reset_mode, token_reset_days, tokens_used, token_period_started_at, fiches_generated, created_at";

const CHANNEL_COLUMNS =
  "link_id, channel, enabled, identification_mode, confidentialite_id, visual_template_id, visual_template_version, visual_template_config, visual_template_params, channel_config";

function fallbackChannels(row: ChatLinkRow): ChatLinkChannels {
  const base = {
    identificationMode: row.identification_mode,
    confidentialiteId: row.confidentialite_id,
    visualTemplateId: row.visual_template_id,
    visualTemplateVersion: row.visual_template_version,
    visualTemplateConfig: parseVisualTemplateConfig(row.visual_template_config),
    visualTemplateParams: parseVisualTemplateParams(row.visual_template_params),
  };
  return {
    page: {
      channel: "page",
      enabled: row.surface === "page",
      ...base,
      widgetConfig: {},
    },
    widget: {
      channel: "widget",
      enabled: row.surface === "widget",
      ...base,
      identificationMode: row.type === "standard" ? "anonymous" : row.identification_mode,
      confidentialiteId: null,
      widgetConfig: parseWidgetConfig(row.widget_config),
    },
  };
}

function toChannel(row: ChannelRow): ChatLinkChannel {
  if (!isChatLinkSurface(row.channel)) {
    throw new Error(`Canal de lien inconnu : ${row.channel}`);
  }
  return {
    channel: row.channel,
    enabled: row.enabled,
    identificationMode: row.identification_mode,
    confidentialiteId: row.confidentialite_id,
    visualTemplateId: row.visual_template_id,
    visualTemplateVersion: row.visual_template_version,
    visualTemplateConfig: parseVisualTemplateConfig(row.visual_template_config),
    visualTemplateParams: parseVisualTemplateParams(row.visual_template_params),
    widgetConfig: row.channel === "widget" ? parseWidgetConfig(row.channel_config) : {},
  };
}

function toQuota(row: ChatLinkRow): ChatLinkQuota {
  return {
    maxFiches: row.max_fiches,
    fichesGenerated: row.fiches_generated,
    maxTokens: row.max_tokens === null ? null : Number(row.max_tokens),
    tokensUsed: Number(row.tokens_used),
    tokenResetMode: parseTokenResetMode(row.token_reset_mode),
    tokenResetDays: row.token_reset_days,
    tokenPeriodStartedAt: row.token_period_started_at.toISOString(),
  };
}

/**
 * Remet à zéro une période tokens échue avant toute lecture ou écriture.
 * La condition est idempotente et ne touche pas les autres liens.
 */
async function resetExpiredTokenPeriod(
  pool: Pool,
  where: string,
  params: unknown[],
): Promise<void> {
  await pool.query(
    `UPDATE chat_links
        SET tokens_used = 0, token_period_started_at = now()
      WHERE token_reset_mode = 'duration'
        AND token_reset_days IS NOT NULL
        AND token_period_started_at + make_interval(days => token_reset_days) <= now()
        AND ${where}`,
    params,
  );
}

function toEntity(row: ChatLinkRow, channels: ChatLinkChannels): ChatLink {
  if (!isChatLinkType(row.type)) {
    throw new Error(`Type de lien inconnu : ${row.type}`);
  }
  const type: ChatLinkType = row.type;
  const summary = legacyChannelFields(channels);
  return {
    id: row.id,
    organizationId: row.organization_id,
    label: row.label,
    type,
    surface: summary.surface,
    identificationMode: summary.identificationMode,
    appUserId: row.app_user_id,
    createdBy: row.created_by,
    actif: row.actif,
    expiresAt: row.expires_at ? row.expires_at.toISOString() : null,
    currentConfigId: row.current_config_id,
    sources: parseLinkSources(row.sources),
    confidentialiteId: summary.confidentialiteId,
    userStateEnabled: row.user_state_enabled,
    visualTemplateId: summary.visualTemplateId,
    visualTemplateVersion: summary.visualTemplateVersion,
    visualTemplateConfig: summary.visualTemplateConfig,
    visualTemplateParams: summary.visualTemplateParams,
    widgetConfig: summary.widgetConfig,
    channels,
    projectOrientation: parseLinkProjectOrientation(row.project_orientation) ?? null,
    collectionBinding: (() => {
      const parsed = parseLinkFicheCollectionBinding(row.collection_binding);
      return parsed.ok ? parsed.value : null;
    })(),
    aiEnabled: row.ai_enabled === true,
    aiProviderId: row.ai_provider_id,
    aiModel: row.ai_model,
    visitCount: row.visit_count,
    lastVisitAt: row.last_visit_at ? row.last_visit_at.toISOString() : null,
    quotas: toQuota(row),
    registrationRequiresApproval: row.registration_requires_approval === true,
    registrationTwoFactorRequired: row.registration_two_factor_required === true,
    profileModelId: row.profile_model_id,
    createdAt: row.created_at.toISOString(),
  };
}

/** Construit les deux canaux lorsque l'entrée ne les fournit pas. */
function channelsFromInput(input: {
  surface: ChatLinkSurface;
  type: ChatLinkType;
  identificationMode: ActiveLinkIdentificationMode;
  confidentialiteId: string | null;
  visualTemplateId: string | null;
  visualTemplateVersion: string | null;
  visualTemplateConfig: Record<string, string>;
  visualTemplateParams: TemplateParamValues;
  widgetConfig: Record<string, unknown>;
}): ChatLinkChannels {
  const base = {
    identificationMode: input.identificationMode,
    confidentialiteId: input.confidentialiteId,
    visualTemplateId: input.visualTemplateId,
    visualTemplateVersion: input.visualTemplateVersion,
    visualTemplateConfig: input.visualTemplateConfig,
    visualTemplateParams: input.visualTemplateParams,
  };
  return {
    page: {
      channel: "page",
      enabled: input.surface === "page",
      ...base,
      widgetConfig: {},
    },
    widget: {
      channel: "widget",
      enabled: input.surface === "widget",
      ...base,
      identificationMode: input.type === "standard" ? "anonymous" : input.identificationMode,
      confidentialiteId: null,
      widgetConfig: input.widgetConfig,
    },
  };
}

async function loadChannels(
  pool: Pick<Pool, "query">,
  rows: ChatLinkRow[],
): Promise<Map<string, ChatLinkChannels>> {
  const result = new Map<string, ChatLinkChannels>();
  for (const row of rows) result.set(row.id, fallbackChannels(row));
  if (rows.length === 0) return result;
  const { rows: channelRows } = await pool.query<ChannelRow>(
    `SELECT ${CHANNEL_COLUMNS}
       FROM chat_link_channels
      WHERE link_id = ANY($1::uuid[])`,
    [rows.map((row) => row.id)],
  );
  for (const channelRow of channelRows) {
    const current = result.get(channelRow.link_id);
    if (current === undefined) continue;
    const channel = toChannel(channelRow);
    result.set(channelRow.link_id, { ...current, [channel.channel]: channel });
  }
  return result;
}

async function upsertChannels(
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
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (link_id, channel) DO UPDATE SET
         enabled = EXCLUDED.enabled,
         identification_mode = EXCLUDED.identification_mode,
         confidentialite_id = EXCLUDED.confidentialite_id,
         visual_template_id = EXCLUDED.visual_template_id,
         visual_template_version = EXCLUDED.visual_template_version,
         visual_template_config = EXCLUDED.visual_template_config,
         visual_template_params = EXCLUDED.visual_template_params,
         channel_config = EXCLUDED.channel_config,
         updated_at = now()`,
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

/** Adapter PostgreSQL du port `ChatLinkRepository` (B018, scopé ADR-0025). */

/**
 * Supprime des chatbots et leurs conversations dans une même transaction.
 * Les conversations doivent partir avant les `chatbot_configs` (FK RESTRICT
 * depuis `conversations` et `conversation_fiche_instances`).
 */
async function deleteLinks(pool: Pool, organizationId: string, ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `DELETE FROM conversations
        WHERE organization_id = $1 AND link_id::text = ANY($2::text[])`,
      [organizationId, ids],
    );
    const result = await client.query(
      `DELETE FROM chat_links
        WHERE organization_id = $1 AND id::text = ANY($2::text[])`,
      [organizationId, ids],
    );
    await client.query("COMMIT");
    return result.rowCount ?? 0;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/** Read configuration without resetting token counters. The bundle must use a
 * read-only snapshot; the ordinary findById retains its quota-reset behavior. */
export async function readChatLinkForBundle(
  db: Pick<Pool, "query">,
  organizationId: string,
  id: string,
): Promise<ChatLink | null> {
  const { rows } = await db.query<ChatLinkRow>(
    `SELECT ${COLUMNS} FROM chat_links WHERE organization_id = $1 AND id = $2`,
    [organizationId, id],
  );
  const row = rows[0];
  if (!row) return null;
  return toEntity(row, (await loadChannels(db, [row])).get(row.id) ?? fallbackChannels(row));
}

export function pgChatLinkRepository(pool: Pool): ChatLinkRepository {
  return {
    async findById(organizationId, id): Promise<ChatLink | null> {
      await resetExpiredTokenPeriod(pool, "organization_id = $1 AND id = $2", [organizationId, id]);
      return readChatLinkForBundle(pool, organizationId, id);
    },

    async findByTokenHash(tokenHash): Promise<ChatLink | null> {
      await resetExpiredTokenPeriod(pool, "token_hash = $1", [tokenHash]);
      const { rows } = await pool.query<ChatLinkRow>(
        `SELECT ${COLUMNS} FROM chat_links WHERE token_hash = $1`,
        [tokenHash],
      );
      const row = rows[0];
      if (!row) return null;
      return toEntity(row, (await loadChannels(pool, [row])).get(row.id) ?? fallbackChannels(row));
    },

    async list(organizationId, filter): Promise<ChatLink[]> {
      await resetExpiredTokenPeriod(pool, "organization_id = $1", [organizationId]);
      const orientation = filter?.projectOrientation ?? null;
      const orientationClause =
        orientation === null
          ? ""
          : orientation === "unclassified"
            ? " AND project_orientation IS NULL"
            : " AND project_orientation = $2";
      const params =
        orientation === null || orientation === "unclassified"
          ? [organizationId]
          : [organizationId, orientation];
      const { rows } = await pool.query<ChatLinkRow>(
        `SELECT ${COLUMNS} FROM chat_links
          WHERE organization_id = $1${orientationClause}
          ORDER BY created_at DESC`,
        params,
      );
      const channels = await loadChannels(pool, rows);
      return rows.map((row) => toEntity(row, channels.get(row.id) ?? fallbackChannels(row)));
    },

    async listRecentlyActive(limit): Promise<RecentChatLink[]> {
      const safeLimit = Math.max(0, Math.min(500, Math.trunc(limit)));
      if (safeLimit === 0) return [];
      const { rows } = await pool.query<{
        organization_id: string;
        id: string;
        current_config_id: string | null;
      }>(
        `SELECT l.organization_id, l.id, l.current_config_id
           FROM chat_links l
           LEFT JOIN LATERAL (
             SELECT max(c.last_message_at) AS last_activity
               FROM conversations c
              WHERE c.link_id = l.id
                AND c.organization_id = l.organization_id
           ) activity ON true
          WHERE l.actif = true
            AND l.current_config_id IS NOT NULL
            AND (l.expires_at IS NULL OR l.expires_at > now())
          ORDER BY activity.last_activity DESC NULLS LAST,
                   l.last_visit_at DESC NULLS LAST,
                   l.created_at DESC
          LIMIT $1`,
        [safeLimit],
      );
      return rows.map((row) => ({
        organizationId: row.organization_id,
        id: row.id,
        currentConfigId: row.current_config_id,
      }));
    },

    async recordVisit(organizationId, id): Promise<void> {
      await pool.query(
        `UPDATE chat_links
            SET visit_count = visit_count + 1, last_visit_at = now()
          WHERE organization_id = $1 AND id = $2`,
        [organizationId, id],
      );
    },

    async create(organizationId, input: CreateChatLinkInput): Promise<ChatLink> {
      const channels = input.channels ?? channelsFromInput(input);
      const summary = legacyChannelFields(channels);
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const { rows } = await client.query<ChatLinkRow>(
          `INSERT INTO chat_links (organization_id, token_hash, token_enc, label, type, surface, identification_mode, registration_requires_approval, registration_two_factor_required, profile_model_id, app_user_id, created_by, expires_at, sources, confidentialite_id, user_state_enabled, visual_template_id, visual_template_version, visual_template_config, visual_template_params, widget_config, project_orientation, collection_binding, ai_enabled, ai_provider_id, ai_model, max_fiches, max_tokens, token_reset_mode, token_reset_days)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30)
           RETURNING ${COLUMNS}`,
          [
            organizationId,
            input.tokenHash,
            input.tokenEnc,
            input.label,
            input.type,
            summary.surface,
            summary.identificationMode,
            input.registrationRequiresApproval === true,
            input.registrationTwoFactorRequired === true,
            input.profileModelId ?? null,
            input.appUserId,
            input.createdBy,
            input.expiresAt,
            JSON.stringify(input.sources),
            summary.confidentialiteId,
            input.userStateEnabled,
            summary.visualTemplateId,
            summary.visualTemplateVersion,
            JSON.stringify(summary.visualTemplateConfig),
            JSON.stringify(summary.visualTemplateParams),
            JSON.stringify(summary.widgetConfig),
            input.projectOrientation ?? null,
            input.collectionBinding == null ? null : JSON.stringify(input.collectionBinding),
            input.aiEnabled !== false,
            input.aiProviderId ?? null,
            input.aiModel ?? null,
            input.maxFiches ?? null,
            input.maxTokens ?? null,
            input.tokenResetMode ?? "manual",
            input.tokenResetMode === "duration" ? (input.tokenResetDays ?? null) : null,
          ],
        );
        const row = rows[0];
        if (!row) throw new Error("Échec de création du lien");
        await upsertChannels(client, row.id, channels);
        await client.query("COMMIT");
        return toEntity(row, channels);
      } catch (error) {
        await client.query("ROLLBACK");
        rethrowOrganizationChatbotLimit(error);
        throw error;
      } finally {
        client.release();
      }
    },

    async getTokenEnc(organizationId, id): Promise<string | null> {
      const { rows } = await pool.query<{ token_enc: string | null }>(
        "SELECT token_enc FROM chat_links WHERE organization_id = $1 AND id = $2",
        [organizationId, id],
      );
      const row = rows[0];
      return row ? row.token_enc : null;
    },

    async setLinkToken(
      organizationId,
      id,
      input: { tokenHash: string; tokenEnc: string },
    ): Promise<ChatLink | null> {
      const { rows } = await pool.query<ChatLinkRow>(
        `UPDATE chat_links SET token_hash = $1, token_enc = $2
          WHERE organization_id = $3 AND id = $4
          RETURNING ${COLUMNS}`,
        [input.tokenHash, input.tokenEnc, organizationId, id],
      );
      const row = rows[0];
      if (!row) return null;
      return toEntity(row, (await loadChannels(pool, [row])).get(row.id) ?? fallbackChannels(row));
    },

    async updateCollectionBinding(organizationId, id, binding): Promise<void> {
      await pool.query(
        `UPDATE chat_links SET collection_binding = $3 WHERE organization_id = $1 AND id = $2`,
        [organizationId, id, binding === null ? null : JSON.stringify(binding)],
      );
    },

    async updateDetails(
      organizationId,
      id,
      patch: {
        label: string;
        surface?: ChatLinkSurface;
        identificationMode?: ActiveLinkIdentificationMode;
        expiresAt: string | null;
        sources: ChatLinkSources;
        confidentialiteId?: string | null;
        userStateEnabled: boolean;
        actif?: boolean;
        visualTemplateId?: string | null;
        visualTemplateVersion?: string | null;
        visualTemplateConfig?: Record<string, string>;
        visualTemplateParams?: TemplateParamValues;
        widgetConfig?: Record<string, unknown>;
        channels?: ChatLinkChannels;
        registrationRequiresApproval?: boolean;
        registrationTwoFactorRequired?: boolean;
        profileModelId?: string | null;
        projectOrientation?: LinkProjectOrientation | null;
        collectionBinding?: LinkFicheCollectionBinding | null;
        aiEnabled?: boolean;
        aiProviderId?: string | null;
        aiModel?: string | null;
        maxFiches?: number | null;
        maxTokens?: number | null;
        tokenResetMode?: TokenResetMode;
        tokenResetDays?: number | null;
      },
    ): Promise<ChatLink | null> {
      const existing = await pool.query<ChatLinkRow>(
        `SELECT ${COLUMNS} FROM chat_links WHERE organization_id = $1 AND id = $2`,
        [organizationId, id],
      );
      const existingRow = existing.rows[0];
      if (!existingRow) return null;
      const existingQuota = toQuota(existingRow);
      const maxFiches = patch.maxFiches === undefined ? existingQuota.maxFiches : patch.maxFiches;
      const maxTokens = patch.maxTokens === undefined ? existingQuota.maxTokens : patch.maxTokens;
      const tokenResetMode = patch.tokenResetMode ?? existingQuota.tokenResetMode;
      const tokenResetDays =
        tokenResetMode === "duration"
          ? patch.tokenResetDays === undefined
            ? existingQuota.tokenResetDays
            : patch.tokenResetDays
          : null;
      const channels =
        patch.channels ??
        (() => {
          const current = fallbackChannels(existingRow);
          return current;
        })();
      const summary = legacyChannelFields(channels);
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const { rows } = await client.query<ChatLinkRow>(
          `UPDATE chat_links SET label = $1, surface = $2, identification_mode = $3, expires_at = $4, sources = $5, confidentialite_id = $6, user_state_enabled = $7, visual_template_id = $8, visual_template_version = $9, visual_template_config = $10, visual_template_params = $11, widget_config = $12, ai_provider_id = $13, ai_model = $14, max_fiches = $15, max_tokens = $16, token_reset_mode = $17, token_reset_days = $18, actif = $19, registration_requires_approval = $20, registration_two_factor_required = COALESCE($21,registration_two_factor_required), profile_model_id = $22, ai_enabled = $25, project_orientation = $26, collection_binding = $27
            WHERE organization_id = $23 AND id = $24
            RETURNING ${COLUMNS}`,
          [
            patch.label,
            summary.surface,
            summary.identificationMode,
            patch.expiresAt,
            JSON.stringify(patch.sources),
            summary.confidentialiteId,
            patch.userStateEnabled,
            summary.visualTemplateId,
            summary.visualTemplateVersion,
            JSON.stringify(summary.visualTemplateConfig),
            JSON.stringify(summary.visualTemplateParams),
            JSON.stringify(summary.widgetConfig),
            patch.aiProviderId ?? null,
            patch.aiModel ?? null,
            maxFiches,
            maxTokens,
            tokenResetMode,
            tokenResetDays,
            patch.actif ?? existingRow.actif,
            patch.registrationRequiresApproval ?? existingRow.registration_requires_approval,
            patch.registrationTwoFactorRequired ?? null,
            patch.profileModelId === undefined
              ? existingRow.profile_model_id
              : patch.profileModelId,
            organizationId,
            id,
            patch.aiEnabled === undefined ? existingRow.ai_enabled : patch.aiEnabled,
            patch.projectOrientation === undefined
              ? existingRow.project_orientation
              : patch.projectOrientation,
            patch.collectionBinding === undefined
              ? existingRow.collection_binding
              : patch.collectionBinding === null
                ? null
                : JSON.stringify(patch.collectionBinding),
          ],
        );
        const row = rows[0];
        if (!row) {
          await client.query("ROLLBACK");
          return null;
        }
        await upsertChannels(client, row.id, channels);
        await client.query("COMMIT");
        return toEntity(row, channels);
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async resetTokenUsage(organizationId, id): Promise<ChatLink | null> {
      const { rows } = await pool.query<ChatLinkRow>(
        `UPDATE chat_links
            SET tokens_used = 0, token_period_started_at = now()
          WHERE organization_id = $1 AND id = $2
          RETURNING ${COLUMNS}`,
        [organizationId, id],
      );
      const row = rows[0];
      if (!row) return null;
      return toEntity(row, (await loadChannels(pool, [row])).get(row.id) ?? fallbackChannels(row));
    },

    async reserveFiche(organizationId, id): Promise<boolean> {
      const result = await pool.query(
        `UPDATE chat_links
            SET fiches_generated = fiches_generated + 1
          WHERE organization_id = $1 AND id = $2
            AND (max_fiches IS NULL OR fiches_generated < max_fiches)`,
        [organizationId, id],
      );
      return (result.rowCount ?? 0) > 0;
    },

    async reserveFiches(organizationId, id, count): Promise<boolean> {
      if (count <= 0) return true;
      const result = await pool.query(
        `UPDATE chat_links
            SET fiches_generated = fiches_generated + $3
          WHERE organization_id = $1 AND id = $2
            AND (max_fiches IS NULL OR fiches_generated + $3 <= max_fiches)`,
        [organizationId, id, count],
      );
      return (result.rowCount ?? 0) > 0;
    },

    async releaseFiche(organizationId, id): Promise<void> {
      await pool.query(
        `UPDATE chat_links
            SET fiches_generated = GREATEST(fiches_generated - 1, 0)
          WHERE organization_id = $1 AND id = $2`,
        [organizationId, id],
      );
    },

    async releaseFiches(organizationId, id, count): Promise<void> {
      if (count <= 0) return;
      await pool.query(
        `UPDATE chat_links
            SET fiches_generated = GREATEST(fiches_generated - $3, 0)
          WHERE organization_id = $1 AND id = $2`,
        [organizationId, id, count],
      );
    },

    async recordAiUsage(organizationId, id, input: AiTokenUsageInput) {
      await resetExpiredTokenPeriod(pool, "organization_id = $1 AND id = $2", [organizationId, id]);
      const promptTokens = Math.max(0, Math.trunc(input.promptTokens));
      const completionTokens = Math.max(0, Math.trunc(input.completionTokens));
      const totalTokens = Math.max(0, Math.trunc(input.totalTokens));
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const { rows } = await client.query<ChatLinkRow>(
          `UPDATE chat_links
              SET tokens_used = tokens_used + $3
            WHERE organization_id = $1 AND id = $2
            RETURNING ${COLUMNS}`,
          [organizationId, id, totalTokens],
        );
        const row = rows[0];
        if (!row) {
          await client.query("ROLLBACK");
          return null;
        }
        await client.query(
          `INSERT INTO chat_link_ai_usage
             (organization_id, link_id, conversation_id, operation,
              prompt_tokens, completion_tokens, total_tokens)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            organizationId,
            id,
            input.conversationId,
            input.operation,
            promptTokens,
            completionTokens,
            totalTokens,
          ],
        );
        await client.query("COMMIT");
        return toQuota(row);
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async delete(organizationId, id): Promise<boolean> {
      return (await deleteLinks(pool, organizationId, [id])) > 0;
    },

    async deleteMany(organizationId, ids): Promise<number> {
      return deleteLinks(pool, organizationId, ids);
    },
  };
}
