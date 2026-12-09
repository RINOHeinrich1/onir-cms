import type { Pool } from "pg";
import { ValidationError } from "@/application/errors";
import type { ChatbotConfigRepository } from "@/application/ports/chatbot-config-repository";
import {
  type ChatbotBehaviorMode,
  type ChatbotCollectionMode,
  type ChatbotConfig,
  DEFAULT_CHATBOT_BEHAVIOR_MODE,
  DEFAULT_CHATBOT_COLLECTION_MODE,
  defaultChatbotFallback,
  type FicheDefinition,
  isChatbotBehaviorMode,
  isChatbotCollectionMode,
  parseChatbotDataSelection,
  parseChatbotFallback,
} from "@/domain/entities/chatbot-config";
import {
  isChatbotMission,
  parseChatbotInformationSources,
} from "@/domain/entities/chatbot-information";
import { defaultSearchToolConfig, parseSearchToolConfig } from "@/domain/fiche-search-tool-config";
import type { TemplateSimpleSettings } from "@/domain/template-settings";
import { normalizeTemplateSimpleSettings } from "@/domain/template-settings";
import { getRuntimeCache } from "@/infrastructure/cache/runtime-cache";
import { cachedChatbotConfigRepository } from "@/infrastructure/db/runtime-cache-repositories";
import { pgRuntimeCacheRevisionReader } from "@/infrastructure/db/runtime-cache-revisions";

type Row = {
  id: string;
  organization_id: string;
  chat_link_id: string;
  version: number;
  system_prompt: string;
  simple_settings: unknown;
  fiche_definitions: unknown;
  data_selection: unknown;
  fallback: unknown;
  collection_mode: string | null;
  search_tool: unknown;
  mission: string | null;
  information_sources: unknown;
  reply_max_tokens: number | null;
  created_by: string | null;
  created_at: Date;
};

const COLUMNS =
  "id, organization_id, chat_link_id, version, system_prompt, simple_settings, fiche_definitions, data_selection, fallback, collection_mode, search_tool, mission, information_sources, reply_max_tokens, created_by, created_at";

function behaviorModeFromSettings(value: unknown): ChatbotBehaviorMode {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const mode = (value as Record<string, unknown>).behaviorMode;
    if (isChatbotBehaviorMode(mode)) return mode;
  }
  return DEFAULT_CHATBOT_BEHAVIOR_MODE;
}

function collectionModeFromRow(value: string | null): ChatbotCollectionMode {
  return isChatbotCollectionMode(value) ? value : DEFAULT_CHATBOT_COLLECTION_MODE;
}

function toConfig(row: Row): ChatbotConfig {
  const simple = normalizeTemplateSimpleSettings(row.simple_settings);
  if (simple === null) {
    throw new Error(`Configuration ${row.id} invalide : réglages simples illisibles`);
  }
  if (!Array.isArray(row.fiche_definitions)) {
    throw new Error(`Configuration ${row.id} invalide : fiches de collecte illisibles`);
  }
  const dataSelection = parseChatbotDataSelection(row.data_selection);
  if (!dataSelection.ok) {
    throw new Error(`Configuration ${row.id} invalide : sélection de données illisible`);
  }
  const fallback = parseChatbotFallback(row.fallback);
  if (!fallback.ok) {
    throw new Error(`Configuration ${row.id} invalide : fallback heuristique illisible`);
  }
  const searchTool = parseSearchToolConfig(row.search_tool);
  if (!searchTool.ok) {
    throw new Error(`Configuration ${row.id} invalide : outil de recherche illisible`);
  }
  const mission = isChatbotMission(row.mission) ? row.mission : undefined;
  const informationSources =
    row.information_sources === null
      ? null
      : parseChatbotInformationSources(row.information_sources);
  if (informationSources !== null && !informationSources.ok) {
    throw new Error(
      `Configuration ${row.id} invalide : sources d'information illisibles (${informationSources.errors.join(" ; ")})`,
    );
  }
  return {
    id: row.id,
    organizationId: row.organization_id,
    chatLinkId: row.chat_link_id,
    version: row.version,
    ...(mission === undefined ? {} : { mission }),
    ...(informationSources === null || !informationSources.ok
      ? {}
      : { informationSources: informationSources.value }),
    behaviorMode: behaviorModeFromSettings(row.simple_settings),
    collectionMode: collectionModeFromRow(row.collection_mode),
    systemPrompt: row.system_prompt,
    simple: simple satisfies TemplateSimpleSettings,
    fiches: row.fiche_definitions as FicheDefinition[],
    dataSelection: dataSelection.value,
    fallback: fallback.value,
    searchTool: searchTool.value,
    replyMaxTokens: row.reply_max_tokens ?? 400,
    createdBy: row.created_by,
    createdAt: row.created_at.toISOString(),
  };
}

export function pgChatbotConfigRepository(
  pool: Pick<Pool, "query" | "connect">,
  options: { bypassCache?: boolean } = {},
): ChatbotConfigRepository {
  const base: ChatbotConfigRepository = {
    async currentForLink(organizationId, chatLinkId) {
      const { rows } = await pool.query<Row>(
        `SELECT ${COLUMNS} FROM chatbot_configs
          WHERE organization_id = $1 AND chat_link_id = $2
          ORDER BY version DESC LIMIT 1`,
        [organizationId, chatLinkId],
      );
      return rows[0] ? toConfig(rows[0]) : null;
    },

    async findById(organizationId, id) {
      const { rows } = await pool.query<Row>(
        `SELECT ${COLUMNS} FROM chatbot_configs
          WHERE organization_id = $1 AND id = $2`,
        [organizationId, id],
      );
      return rows[0] ? toConfig(rows[0]) : null;
    },

    async listVersions(organizationId, chatLinkId) {
      const { rows } = await pool.query<Row>(
        `SELECT ${COLUMNS} FROM chatbot_configs
          WHERE organization_id = $1 AND chat_link_id = $2
          ORDER BY version DESC`,
        [organizationId, chatLinkId],
      );
      return rows.map(toConfig);
    },

    async createVersion(organizationId, chatLinkId, input, createdBy) {
      const models = input.informationSources?.dataSources?.models;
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
      const information = parseChatbotInformationSources(input.informationSources);
      if (!information.ok) throw new ValidationError(information.errors.join(" ; "));
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const link = await client.query(
          "SELECT id FROM chat_links WHERE organization_id = $1 AND id = $2 FOR UPDATE",
          [organizationId, chatLinkId],
        );
        if (!link.rows[0]) throw new Error("Chatbot introuvable");
        const current = await client.query<{ max: number }>(
          `SELECT COALESCE(MAX(version), 0) AS max FROM chatbot_configs
            WHERE organization_id = $1 AND chat_link_id = $2`,
          [organizationId, chatLinkId],
        );
        const version = Number(current.rows[0]?.max ?? 0) + 1;
        const inserted = await client.query<Row>(
          `INSERT INTO chatbot_configs
             (organization_id, chat_link_id, version, system_prompt, simple_settings,
              fiche_definitions, data_selection, fallback, collection_mode, search_tool,
              mission, information_sources, reply_max_tokens, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
           RETURNING ${COLUMNS}`,
          [
            organizationId,
            chatLinkId,
            version,
            input.systemPrompt,
            JSON.stringify({ ...input.simple, behaviorMode: input.behaviorMode }),
            JSON.stringify(input.fiches),
            JSON.stringify(input.dataSelection),
            JSON.stringify(input.fallback ?? defaultChatbotFallback()),
            input.collectionMode ?? DEFAULT_CHATBOT_COLLECTION_MODE,
            JSON.stringify(input.searchTool ?? defaultSearchToolConfig()),
            input.mission ?? null,
            JSON.stringify(information.value),
            input.replyMaxTokens ?? 400,
            createdBy,
          ],
        );
        const row = inserted.rows[0];
        if (!row) throw new Error("Échec de création de la configuration");
        await client.query(
          "UPDATE chat_links SET current_config_id = $1 WHERE organization_id = $2 AND id = $3",
          [row.id, organizationId, chatLinkId],
        );
        await client.query("COMMIT");
        return toConfig(row);
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  };
  const cache = options.bypassCache === true ? null : getRuntimeCache();
  return cache === null
    ? base
    : cachedChatbotConfigRepository(base, cache, pgRuntimeCacheRevisionReader(pool, "link-config"));
}

/** Objectif lisible des configurations courantes de plusieurs chatbots. */
export async function listChatbotObjectives(
  pool: Pool,
  organizationId: string,
  chatLinkIds: readonly string[],
): Promise<Map<string, string>> {
  if (chatLinkIds.length === 0) return new Map();
  const { rows } = await pool.query<{ chat_link_id: string; objective: string | null }>(
    `SELECT DISTINCT ON (chat_link_id)
            chat_link_id,
            NULLIF(btrim(simple_settings->>'objective'), '') AS objective
       FROM chatbot_configs
      WHERE organization_id = $1
        AND chat_link_id = ANY($2::uuid[])
      ORDER BY chat_link_id, version DESC`,
    [organizationId, chatLinkIds],
  );
  return new Map(
    rows.flatMap((row) =>
      row.objective === null ? [] : [[row.chat_link_id, row.objective] as const],
    ),
  );
}
