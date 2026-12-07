import type { Pool } from "pg";
import type {
  ConversationRepository,
  ConversationStatusCounts,
  ConversationSummary,
  CreateConversationInput,
} from "@/application/ports/conversation-repository";
import {
  type AttachmentView,
  isAttachmentMime,
  toAttachmentView,
} from "@/domain/entities/attachment";
import {
  type ChatMessage,
  type ChatMessageMedia,
  type ChatMessageRole,
  type Conversation,
  type ConversationInterventionMode,
  isChatMessageRole,
  isStatutConversation,
  type VisitorContact,
} from "@/domain/entities/chat";
import type { ConversationHistoryPage } from "@/domain/entities/conversation-history";
import type { ConversationIncidentKind } from "@/domain/entities/conversation-incident";
import { isTypeMedia } from "@/domain/entities/media";
import { parseMessageBlocks } from "@/domain/tool-blocks";

type ConversationRow = {
  id: string;
  organization_id: string;
  link_id: string;
  visitor_nom: string;
  visitor_email: string;
  visitor_contacts: unknown;
  prospect_id: string | null;
  statut: string;
  last_message_at: Date | null;
  consentement_at: Date | null;
  confidentialite_id: string | null;
  channel: string;
  intervention_mode: string;
  assigned_user_id: string | null;
  last_operator_user_id: string | null;
  human_takeover_at: Date | null;
  last_visitor_message_at: Date | null;
  last_operator_message_at: Date | null;
  archivee: boolean;
  config_id: string | null;
  active_fiche_instance_id: string | null;
  outcome: string | null;
  access_mode: string;
  internal_user_id: string | null;
  created_at: Date;
};

const CONVERSATION_COLUMNS =
  "id, organization_id, link_id, visitor_nom, visitor_email, visitor_contacts, prospect_id, statut, last_message_at, consentement_at, confidentialite_id, channel, intervention_mode, assigned_user_id, last_operator_user_id, human_takeover_at, last_visitor_message_at, last_operator_message_at, archivee, config_id, active_fiche_instance_id, outcome, access_mode, internal_user_id, created_at";

type MessageRow = {
  id: string;
  conversation_id: string;
  role: string;
  content: string;
  medias: unknown;
  blocks?: unknown;
  attachments?: unknown;
  author_user_id?: string | null;
  author_name?: string | null;
  created_at: Date;
};

const MESSAGE_COLUMNS =
  "id, conversation_id, role, content, medias, blocks, author_user_id, created_at";
const MESSAGE_COLUMNS_M =
  "m.id, m.conversation_id, m.role, m.content, m.medias, m.blocks, m.author_user_id, m.created_at";
const MESSAGE_COLUMNS_WITH_ATTACHMENTS = `${MESSAGE_COLUMNS_M}, COALESCE(att.items, '[]'::json) AS attachments`;
const MESSAGE_AUTHOR_SELECT = "COALESCE(u.name, u.email) AS author_name";
const MESSAGE_AUTHOR_JOIN = "LEFT JOIN users u ON u.id = m.author_user_id";

function parseContacts(value: unknown): VisitorContact[] {
  if (!Array.isArray(value)) return [];
  const contacts: VisitorContact[] = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    if (typeof record.type === "string" && typeof record.valeur === "string") {
      contacts.push({ type: record.type, valeur: record.valeur });
    }
  }
  return contacts;
}

function toConversation(
  row: ConversationRow,
  names: ReadonlyMap<string, string> = new Map(),
): Conversation {
  const interventionMode: ConversationInterventionMode =
    row.intervention_mode === "human" ? "human" : "ai";
  return {
    id: row.id,
    organizationId: row.organization_id,
    linkId: row.link_id,
    visitorNom: row.visitor_nom,
    visitorEmail: row.visitor_email,
    visitorContacts: parseContacts(row.visitor_contacts),
    prospectId: row.prospect_id,
    statut: isStatutConversation(row.statut) ? row.statut : "en_cours",
    lastMessageAt: row.last_message_at ? row.last_message_at.toISOString() : null,
    consentementAt: row.consentement_at ? row.consentement_at.toISOString() : null,
    confidentialiteId: row.confidentialite_id,
    channel: row.channel === "widget" ? "widget" : "page",
    interventionMode,
    assignedUserId: row.assigned_user_id,
    assignedOperatorName:
      row.assigned_user_id === null ? null : (names.get(row.assigned_user_id) ?? null),
    lastOperatorUserId: row.last_operator_user_id,
    lastOperatorName:
      row.last_operator_user_id === null ? null : (names.get(row.last_operator_user_id) ?? null),
    humanTakeoverAt: row.human_takeover_at ? row.human_takeover_at.toISOString() : null,
    lastVisitorMessageAt: row.last_visitor_message_at
      ? row.last_visitor_message_at.toISOString()
      : null,
    lastOperatorMessageAt: row.last_operator_message_at
      ? row.last_operator_message_at.toISOString()
      : null,
    archivee: row.archivee,
    configId: row.config_id,
    activeFicheInstanceId: row.active_fiche_instance_id,
    outcome: row.outcome,
    accessMode: row.access_mode === "internal" ? "internal" : "public",
    internalUserId: row.internal_user_id,
    createdAt: row.created_at.toISOString(),
  };
}

/** Noms lisibles (nom, sinon email) pour les opérateurs référencés. */
async function loadUserNames(pool: Pool, ids: readonly string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id) => id !== ""))];
  if (unique.length === 0) return new Map();
  const { rows } = await pool.query<{ id: string; name: string | null; email: string }>(
    `SELECT id, name, email FROM users WHERE id = ANY($1::uuid[])`,
    [unique],
  );
  return new Map(
    rows.map((row) => [row.id, row.name === null || row.name.trim() === "" ? row.email : row.name]),
  );
}

/** Médias d'un message : `[]` si non calculés (NULL) ou JSON invalide. */
function parseMedias(value: unknown): ChatMessageMedia[] {
  if (!Array.isArray(value)) return [];
  const medias: ChatMessageMedia[] = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const id = record.id;
    const type = record.type;
    const libelle = record.libelle;
    const url = record.url;
    if (
      typeof id === "string" &&
      typeof type === "string" &&
      isTypeMedia(type) &&
      typeof libelle === "string" &&
      typeof url === "string"
    ) {
      medias.push({
        id,
        type,
        libelle,
        url,
        mime: typeof record.mime === "string" ? record.mime : null,
      });
    }
  }
  return medias;
}

function parseAttachments(value: unknown): AttachmentView[] {
  if (!Array.isArray(value)) return [];
  const attachments: AttachmentView[] = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    if (
      typeof record.id !== "string" ||
      typeof record.conversationId !== "string" ||
      typeof record.fieldName !== "string" ||
      typeof record.fieldLabel !== "string" ||
      typeof record.originalName !== "string" ||
      typeof record.mime !== "string" ||
      !isAttachmentMime(record.mime) ||
      typeof record.sizeBytes !== "number" ||
      typeof record.createdAt !== "string"
    ) {
      continue;
    }
    attachments.push(
      toAttachmentView({
        id: record.id,
        organizationId: "",
        conversationId: record.conversationId,
        messageId: typeof record.messageId === "string" ? record.messageId : null,
        fieldName: record.fieldName,
        fieldLabel: record.fieldLabel,
        originalName: record.originalName,
        mime: record.mime,
        sizeBytes: record.sizeBytes,
        storageKey: "",
        sha256: "",
        createdAt: record.createdAt,
      }),
    );
  }
  return attachments;
}

function toMessage(row: MessageRow): ChatMessage {
  const role: ChatMessageRole = isChatMessageRole(row.role) ? row.role : "user";
  return {
    id: row.id,
    conversationId: row.conversation_id,
    role,
    content: row.content,
    medias: parseMedias(row.medias),
    mediasComputed: row.medias !== null && row.medias !== undefined,
    blocks: parseMessageBlocks(row.blocks),
    attachments: parseAttachments(row.attachments),
    authorUserId: row.author_user_id ?? null,
    authorName: row.author_name ?? null,
    createdAt: row.created_at.toISOString(),
  };
}

type HistoryCursor = { at: string; id: string };

const HISTORY_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function encodeHistoryCursor(row: {
  last_message_at: Date | null;
  created_at: Date;
  id: string;
}): string {
  return Buffer.from(
    JSON.stringify({
      at: (row.last_message_at ?? row.created_at).toISOString(),
      id: row.id,
    } satisfies HistoryCursor),
  ).toString("base64url");
}

function decodeHistoryCursor(cursor: string | null): HistoryCursor | null {
  if (cursor === null) return null;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown;
    if (parsed === null || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    if (
      typeof record.at !== "string" ||
      typeof record.id !== "string" ||
      !HISTORY_UUID_PATTERN.test(record.id) ||
      Number.isNaN(new Date(record.at).getTime())
    ) {
      return null;
    }
    return { at: record.at, id: record.id };
  } catch {
    return null;
  }
}

/** Adapter PostgreSQL du port `ConversationRepository` (B020, scopé ADR-0025). */
export function pgConversationRepository(pool: Pool): ConversationRepository {
  return {
    async findById(organizationId, id, allowedLinkIds = null): Promise<Conversation | null> {
      const params: unknown[] = [organizationId, id];
      let scopeClause = "";
      if (allowedLinkIds !== null) {
        params.push(allowedLinkIds);
        scopeClause = " AND link_id = ANY($3::uuid[])";
      }
      const { rows } = await pool.query<ConversationRow>(
        `SELECT ${CONVERSATION_COLUMNS} FROM conversations
          WHERE organization_id = $1 AND id = $2${scopeClause}`,
        params,
      );
      const row = rows[0];
      if (!row) return null;
      const names = await loadUserNames(
        pool,
        [row.assigned_user_id, row.last_operator_user_id].filter(
          (value): value is string => value !== null,
        ),
      );
      return toConversation(row, names);
    },

    async findByIdPublic(id): Promise<Conversation | null> {
      const { rows } = await pool.query<ConversationRow>(
        `SELECT ${CONVERSATION_COLUMNS} FROM conversations WHERE id = $1`,
        [id],
      );
      const row = rows[0];
      return row ? toConversation(row) : null;
    },

    async findOpenByLinkAndProspect(
      organizationId,
      linkId,
      prospectId,
      channel = "page",
    ): Promise<Conversation | null> {
      const { rows } = await pool.query<ConversationRow>(
        `SELECT ${CONVERSATION_COLUMNS} FROM conversations
         WHERE organization_id = $1 AND link_id = $2 AND prospect_id = $3
           AND channel = $4 AND statut = 'en_cours'
         ORDER BY created_at DESC LIMIT 1`,
        [organizationId, linkId, prospectId, channel],
      );
      const row = rows[0];
      return row ? toConversation(row) : null;
    },

    async listHistoryForVerifiedVisitor(
      organizationId,
      linkId,
      email,
      cursor,
      limit,
    ): Promise<ConversationHistoryPage> {
      const decoded = decodeHistoryCursor(cursor);
      const pageSize = Math.max(1, Math.min(50, limit));
      const { rows } = await pool.query<{
        id: string;
        link_id: string;
        link_label: string;
        statut: string;
        last_message_at: Date | null;
        created_at: Date;
      }>(
        `SELECT c.id, c.link_id, l.label AS link_label, c.statut,
                c.last_message_at, c.created_at
           FROM conversations c
           JOIN chat_links l
             ON l.id = c.link_id AND l.organization_id = c.organization_id
          JOIN organizations o
             ON o.id = c.organization_id
          WHERE c.organization_id = $1
            AND c.link_id = $2
            AND lower(c.visitor_email) = lower($3)
            AND c.visitor_email_verified_at IS NOT NULL
            AND c.archivee = false
            AND c.channel = 'page'
            AND l.actif = true
            AND o.suspended_at IS NULL
            AND (
              $4::timestamptz IS NULL
              OR (COALESCE(c.last_message_at, c.created_at), c.id) < ($4::timestamptz, $5::uuid)
            )
          ORDER BY COALESCE(c.last_message_at, c.created_at) DESC, c.id DESC
          LIMIT $6`,
        [organizationId, linkId, email, decoded?.at ?? null, decoded?.id ?? null, pageSize + 1],
      );
      const pageRows = rows.slice(0, pageSize);
      const last = pageRows.at(-1);
      return {
        conversations: pageRows.map((row) => ({
          id: row.id,
          linkId: row.link_id,
          assistantName: row.link_label,
          title: row.link_label,
          statut: isStatutConversation(row.statut) ? row.statut : "en_cours",
          lastMessageAt: row.last_message_at ? row.last_message_at.toISOString() : null,
          createdAt: row.created_at.toISOString(),
        })),
        nextCursor: rows.length > pageSize && last !== undefined ? encodeHistoryCursor(last) : null,
      };
    },

    async findByIdForVerifiedVisitor(
      organizationId,
      linkId,
      email,
      id,
    ): Promise<Conversation | null> {
      const { rows } = await pool.query<ConversationRow>(
        `SELECT ${CONVERSATION_COLUMNS}
           FROM conversations
          WHERE organization_id = $1
            AND link_id = $2
            AND id = $3
            AND lower(visitor_email) = lower($4)
            AND visitor_email_verified_at IS NOT NULL
            AND archivee = false`,
        [organizationId, linkId, id, email],
      );
      const row = rows[0];
      if (!row) return null;
      const names = await loadUserNames(
        pool,
        [row.assigned_user_id, row.last_operator_user_id].filter(
          (value): value is string => value !== null,
        ),
      );
      return toConversation(row, names);
    },

    async findOpenByLinkAndInternalUser(
      organizationId,
      linkId,
      userId,
    ): Promise<Conversation | null> {
      const { rows } = await pool.query<ConversationRow>(
        `SELECT ${CONVERSATION_COLUMNS} FROM conversations
          WHERE organization_id = $1
            AND link_id = $2
            AND internal_user_id = $3
            AND access_mode = 'internal'
            AND channel = 'page'
            AND statut = 'en_cours'
          ORDER BY created_at DESC LIMIT 1`,
        [organizationId, linkId, userId],
      );
      const row = rows[0];
      return row ? toConversation(row) : null;
    },

    async findByIdForInternalUser(organizationId, userId, id): Promise<Conversation | null> {
      const { rows } = await pool.query<ConversationRow>(
        `SELECT ${CONVERSATION_COLUMNS} FROM conversations
          WHERE organization_id = $1
            AND id = $2
            AND access_mode = 'internal'
            AND internal_user_id = $3`,
        [organizationId, id, userId],
      );
      const row = rows[0];
      return row ? toConversation(row) : null;
    },

    async listInternalConversations(organizationId, userId): Promise<Conversation[]> {
      const { rows } = await pool.query<ConversationRow>(
        `SELECT ${CONVERSATION_COLUMNS} FROM conversations
          WHERE organization_id = $1
            AND access_mode = 'internal'
            AND ($2::uuid IS NULL OR internal_user_id = $2)
          ORDER BY COALESCE(last_message_at, created_at) DESC
          LIMIT 200`,
        [organizationId, userId],
      );
      return rows.map((row) => toConversation(row));
    },

    async listWithDetails(
      organizationId,
      filter,
      linkLabel: string | string[] | null = null,
      allowedLinkIds: string[] | null = null,
    ): Promise<ConversationSummary[]> {
      const clause =
        filter === "en_cours"
          ? "WHERE cv.organization_id = $1 AND cv.statut = 'en_cours' AND cv.archivee = false"
          : filter === "finalisees"
            ? "WHERE cv.organization_id = $1 AND cv.statut = 'finalisee' AND cv.archivee = false"
            : filter === "archivees"
              ? "WHERE cv.organization_id = $1 AND cv.archivee = true"
              : "WHERE cv.organization_id = $1 AND cv.archivee = false";
      const params: unknown[] = [organizationId];
      let linkClause = "";
      const linkLabels =
        linkLabel === null ? null : Array.isArray(linkLabel) ? linkLabel : [linkLabel];
      if (linkLabels !== null && linkLabels.length > 0) {
        params.push(linkLabels);
        linkClause = `AND l.label = ANY($${params.length}::text[])`;
      }
      let scopeClause = "";
      if (allowedLinkIds !== null) {
        params.push(allowedLinkIds);
        scopeClause = `AND cv.link_id = ANY($${params.length}::uuid[])`;
      }
      const { rows } = await pool.query<{
        id: string;
        visitor_nom: string;
        visitor_email: string;
        link_id: string;
        link_label: string;
        link_type: string;
        prospect_id: string | null;
        statut: string;
        message_count: number;
        last_message_at: Date | null;
        archivee: boolean;
        intervention_mode: string;
        assigned_user_id: string | null;
        last_operator_user_id: string | null;
        last_visitor_message_at: Date | null;
        last_operator_message_at: Date | null;
        human_takeover_at: Date | null;
        incident_kinds: string[] | null;
        created_at: Date;
      }>(
        `SELECT cv.id, cv.visitor_nom, cv.visitor_email, cv.link_id, cv.prospect_id, cv.statut,
                cv.last_message_at, cv.archivee, cv.created_at,
                cv.intervention_mode, cv.assigned_user_id, cv.last_operator_user_id,
                cv.last_visitor_message_at, cv.last_operator_message_at, cv.human_takeover_at,
                ARRAY(
                  SELECT DISTINCT i.kind
                    FROM conversation_incidents i
                   WHERE i.conversation_id = cv.id AND i.status = 'open'
                ) AS incident_kinds,
                l.label AS link_label, l.type AS link_type,
                (SELECT count(*)::int FROM chat_messages m WHERE m.conversation_id = cv.id) AS message_count
         FROM conversations cv
         JOIN chat_links l ON l.id = cv.link_id AND l.organization_id = cv.organization_id
         ${clause} ${linkClause} ${scopeClause}
         ORDER BY coalesce(cv.last_message_at, cv.created_at) DESC`,
        params,
      );
      const names = await loadUserNames(
        pool,
        rows.flatMap((row) =>
          [row.assigned_user_id, row.last_operator_user_id].filter(
            (value): value is string => value !== null,
          ),
        ),
      );
      return rows.map((row) => {
        const interventionMode: ConversationInterventionMode =
          row.intervention_mode === "human" ? "human" : "ai";
        const awaitingOperator =
          interventionMode === "human" &&
          row.last_visitor_message_at !== null &&
          (row.last_operator_message_at === null ||
            row.last_visitor_message_at.getTime() > row.last_operator_message_at.getTime());
        return {
          id: row.id,
          visitorNom: row.visitor_nom,
          visitorEmail: row.visitor_email,
          linkId: row.link_id,
          linkLabel: row.link_label,
          linkType: row.link_type,
          prospectId: row.prospect_id,
          statut: isStatutConversation(row.statut) ? row.statut : "en_cours",
          messageCount: row.message_count,
          lastMessageAt: row.last_message_at ? row.last_message_at.toISOString() : null,
          archivee: row.archivee,
          createdAt: row.created_at.toISOString(),
          interventionMode,
          assignedOperatorId: row.assigned_user_id,
          assignedOperatorName:
            row.assigned_user_id === null ? null : (names.get(row.assigned_user_id) ?? null),
          lastOperatorName:
            row.last_operator_user_id === null
              ? null
              : (names.get(row.last_operator_user_id) ?? null),
          awaitingOperator,
          humanTakeoverAt:
            row.human_takeover_at === null ? null : row.human_takeover_at.toISOString(),
          incidentKinds: (row.incident_kinds ?? []).filter(
            (kind): kind is ConversationIncidentKind =>
              kind === "ai_reply_failed" ||
              kind === "fiche_generation_failed" ||
              kind === "field_extraction_failed",
          ),
        };
      });
    },

    async countByStatut(organizationId): Promise<ConversationStatusCounts> {
      const { rows } = await pool.query<{ en_cours: number; finalisees: number }>(
        `SELECT
           count(*) FILTER (WHERE statut = 'en_cours')::int AS en_cours,
           count(*) FILTER (WHERE statut = 'finalisee')::int AS finalisees
         FROM conversations
         WHERE organization_id = $1 AND archivee = false`,
        [organizationId],
      );
      const row = rows[0];
      return { enCours: row?.en_cours ?? 0, finalisees: row?.finalisees ?? 0 };
    },

    async create(organizationId, input: CreateConversationInput): Promise<Conversation> {
      const { rows } = await pool.query<ConversationRow>(
        `INSERT INTO conversations (organization_id, link_id, visitor_nom, visitor_email, visitor_contacts, prospect_id, consentement_at, confidentialite_id, channel, config_id, access_mode, internal_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING ${CONVERSATION_COLUMNS}`,
        [
          organizationId,
          input.linkId,
          input.visitorNom,
          input.visitorEmail,
          JSON.stringify(input.visitorContacts),
          input.prospectId,
          input.consentementAt,
          input.confidentialiteId,
          input.channel ?? "page",
          input.configId ?? null,
          input.accessMode ?? "public",
          input.internalUserId ?? null,
        ],
      );
      const row = rows[0];
      if (!row) throw new Error("Échec de création de la conversation");
      return toConversation(row);
    },

    async markEmailVerified(organizationId, id, verifiedAt): Promise<void> {
      await pool.query(
        `UPDATE conversations SET visitor_email_verified_at = $1, updated_at = now()
          WHERE organization_id = $2 AND id = $3`,
        [verifiedAt, organizationId, id],
      );
    },

    async setConfig(organizationId, id, configId, activeFicheInstanceId = null): Promise<void> {
      await pool.query(
        `UPDATE conversations
            SET config_id = $1, active_fiche_instance_id = $2, updated_at = now()
          WHERE organization_id = $3 AND id = $4`,
        [configId, activeFicheInstanceId, organizationId, id],
      );
    },

    async setOutcome(organizationId, id, outcome): Promise<void> {
      await pool.query(
        `UPDATE conversations SET outcome = $1, updated_at = now()
          WHERE organization_id = $2 AND id = $3`,
        [outcome, organizationId, id],
      );
    },

    async markFinalisee(organizationId, id): Promise<void> {
      await pool.query(
        `UPDATE conversations SET statut = 'finalisee', updated_at = now()
          WHERE organization_id = $1 AND id = $2`,
        [organizationId, id],
      );
    },

    async setArchivee(organizationId, id, archivee): Promise<boolean> {
      const result = await pool.query(
        `UPDATE conversations SET archivee = $1, updated_at = now()
          WHERE organization_id = $2 AND id = $3`,
        [archivee, organizationId, id],
      );
      return (result.rowCount ?? 0) > 0;
    },

    async appendUserMessageIdempotent(
      organizationId,
      conversationId,
      clientMessageId,
      content,
      attachmentIds = [],
    ) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const { rows } = await client.query<MessageRow>(
          `WITH target AS (SELECT id FROM conversations WHERE organization_id = $1 AND id = $2),
             inserted AS (
               INSERT INTO chat_messages (conversation_id, role, content, client_message_id)
               SELECT id, 'user', $4, $3::uuid FROM target
               ON CONFLICT (conversation_id, client_message_id) WHERE client_message_id IS NOT NULL DO NOTHING
               RETURNING ${MESSAGE_COLUMNS}
             ) SELECT * FROM inserted`,
          [organizationId, conversationId, clientMessageId, content],
        );
        let row = rows[0];
        if (row && attachmentIds.length > 0) {
          const linked = await client.query(
            `UPDATE conversation_attachments SET message_id = $1
              WHERE organization_id = $2 AND conversation_id = $3 AND id = ANY($4::uuid[]) AND message_id IS NULL RETURNING id`,
            [row.id, organizationId, conversationId, attachmentIds],
          );
          if ((linked.rowCount ?? 0) !== attachmentIds.length)
            throw new Error("Pièce jointe introuvable ou déjà rattachée");
        }
        if (!row) {
          const existing = await client.query<MessageRow>(
            `SELECT ${MESSAGE_COLUMNS_M} FROM chat_messages m
              JOIN conversations c ON c.id = m.conversation_id AND c.organization_id = $1
              WHERE m.conversation_id = $2 AND m.client_message_id = $3::uuid`,
            [organizationId, conversationId, clientMessageId],
          );
          row = existing.rows[0];
        }
        if (!row) throw new Error("Échec d'enregistrement du message");
        await client.query("COMMIT");
        return { message: toMessage(row), created: rows.length > 0 };
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
    async findReplyForUserMessage(organizationId, conversationId, userMessageId) {
      const { rows } = await pool.query<MessageRow>(
        `SELECT ${MESSAGE_COLUMNS_WITH_ATTACHMENTS}
          FROM chat_messages m
          JOIN conversations c ON c.id = m.conversation_id AND c.organization_id = $1
          LEFT JOIN LATERAL (
            SELECT json_agg(json_build_object(
              'id', a.id, 'conversationId', a.conversation_id, 'messageId', a.message_id,
              'fieldName', a.field_name, 'fieldLabel', a.field_label,
              'originalName', a.original_name, 'mime', a.mime,
              'sizeBytes', a.size_bytes, 'createdAt', a.created_at
            ) ORDER BY a.created_at) AS items
            FROM conversation_attachments a WHERE a.message_id = m.id
          ) att ON true
          WHERE m.conversation_id = $2 AND m.reply_to_message_id = $3 AND m.role = 'assistant'
          ORDER BY m.created_at DESC LIMIT 1`,
        [organizationId, conversationId, userMessageId],
      );
      return rows[0] ? toMessage(rows[0]) : null;
    },
    async appendMessage(
      organizationId,
      conversationId,
      role,
      content,
      attachmentIds = [],
      authorUserId = null,
      blocks = [],
      replyToMessageId,
    ): Promise<ChatMessage> {
      // Message + rattachement des pièces dans une même transaction : un échec
      // de rattachement ne laisse pas de message partiel.
      const client = await pool.connect();
      let row: MessageRow | undefined;
      const timestampUpdate =
        role === "user"
          ? ", last_visitor_message_at = now()"
          : role === "operator"
            ? ", last_operator_message_at = now()"
            : "";
      try {
        await client.query("BEGIN");
        const { rows } = await client.query<MessageRow>(
          `WITH target AS (
             SELECT id FROM conversations WHERE organization_id = $1 AND id = $2
           ), inserted AS (
             INSERT INTO chat_messages (conversation_id, role, content, author_user_id, blocks, reply_to_message_id)
             SELECT id, $3, $4, $5, $6::jsonb, $7::uuid FROM target
             RETURNING ${MESSAGE_COLUMNS}
           )
           SELECT * FROM inserted`,
          [
            organizationId,
            conversationId,
            role,
            content,
            authorUserId,
            JSON.stringify(blocks),
            replyToMessageId ?? null,
          ],
        );
        row = rows[0];
        if (!row) throw new Error("Échec d'enregistrement du message");

        if (attachmentIds.length > 0) {
          const linked = await client.query(
            `UPDATE conversation_attachments
                SET message_id = $1
              WHERE organization_id = $2 AND conversation_id = $3
                AND id = ANY($4::uuid[]) AND message_id IS NULL
              RETURNING id`,
            [row.id, organizationId, conversationId, attachmentIds],
          );
          if ((linked.rowCount ?? 0) !== attachmentIds.length) {
            throw new Error("Pièce jointe introuvable ou déjà rattachée");
          }
        }

        await client.query(
          `UPDATE conversations
              SET last_message_at = now(), updated_at = now()${timestampUpdate}
            WHERE organization_id = $1 AND id = $2`,
          [organizationId, conversationId],
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
      if (row === undefined) throw new Error("Échec d'enregistrement du message");
      const saved = await this.findMessage(organizationId, row.id);
      if (saved === null) throw new Error("Échec d'enregistrement du message");
      return saved;
    },

    async appendOperatorMessage(
      organizationId,
      conversationId,
      content,
      authorUserId,
    ): Promise<{ message: ChatMessage; conversation: Conversation } | null> {
      const client = await pool.connect();
      let messageRow: MessageRow | undefined;
      let conversationRow: ConversationRow | undefined;
      try {
        await client.query("BEGIN");
        const updated = await client.query<ConversationRow>(
          `UPDATE conversations
              SET intervention_mode = 'human',
                  assigned_user_id = $3,
                  last_operator_user_id = $3,
                  human_takeover_at = COALESCE(human_takeover_at, now()),
                  last_operator_message_at = now(),
                  last_message_at = now(),
                  updated_at = now()
            WHERE organization_id = $1 AND id = $2 AND statut <> 'finalisee'
            RETURNING ${CONVERSATION_COLUMNS}`,
          [organizationId, conversationId, authorUserId],
        );
        conversationRow = updated.rows[0];
        if (!conversationRow) {
          await client.query("ROLLBACK");
          return null;
        }
        const inserted = await client.query<MessageRow>(
          `INSERT INTO chat_messages (conversation_id, role, content, author_user_id)
           VALUES ($1, 'operator', $2, $3)
           RETURNING ${MESSAGE_COLUMNS}`,
          [conversationId, content, authorUserId],
        );
        messageRow = inserted.rows[0];
        if (!messageRow) throw new Error("Échec d'enregistrement du message");
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }

      const names = await loadUserNames(
        pool,
        [conversationRow.assigned_user_id, conversationRow.last_operator_user_id].filter(
          (value): value is string => value !== null,
        ),
      );
      const message = await this.findMessage(organizationId, messageRow.id);
      if (message === null) throw new Error("Échec d'enregistrement du message");
      return { message, conversation: toConversation(conversationRow, names) };
    },

    async takeOverConversation(
      organizationId,
      conversationId,
      userId,
    ): Promise<Conversation | null> {
      const { rows } = await pool.query<ConversationRow>(
        `UPDATE conversations
            SET intervention_mode = 'human',
                assigned_user_id = $3,
                last_operator_user_id = $3,
                human_takeover_at = now(),
                updated_at = now()
          WHERE organization_id = $1 AND id = $2 AND statut <> 'finalisee'
          RETURNING ${CONVERSATION_COLUMNS}`,
        [organizationId, conversationId, userId],
      );
      const row = rows[0];
      if (!row) return null;
      const names = await loadUserNames(
        pool,
        [row.assigned_user_id, row.last_operator_user_id].filter(
          (value): value is string => value !== null,
        ),
      );
      return toConversation(row, names);
    },

    async releaseConversation(organizationId, conversationId): Promise<Conversation | null> {
      const { rows } = await pool.query<ConversationRow>(
        `UPDATE conversations
            SET intervention_mode = 'ai',
                assigned_user_id = NULL,
                updated_at = now()
          WHERE organization_id = $1 AND id = $2
          RETURNING ${CONVERSATION_COLUMNS}`,
        [organizationId, conversationId],
      );
      const row = rows[0];
      if (!row) return null;
      const names = await loadUserNames(
        pool,
        [row.assigned_user_id, row.last_operator_user_id].filter(
          (value): value is string => value !== null,
        ),
      );
      return toConversation(row, names);
    },

    async findMessage(organizationId, id): Promise<ChatMessage | null> {
      const { rows } = await pool.query<MessageRow>(
        `SELECT ${MESSAGE_COLUMNS_WITH_ATTACHMENTS}, ${MESSAGE_AUTHOR_SELECT}
           FROM chat_messages m
           JOIN conversations c ON c.id = m.conversation_id AND c.organization_id = $1
           ${MESSAGE_AUTHOR_JOIN}
           LEFT JOIN LATERAL (
             SELECT json_agg(json_build_object(
               'id', a.id, 'conversationId', a.conversation_id, 'messageId', a.message_id,
               'fieldName', a.field_name, 'fieldLabel', a.field_label,
               'originalName', a.original_name, 'mime', a.mime,
               'sizeBytes', a.size_bytes, 'createdAt', a.created_at
             ) ORDER BY a.created_at) AS items
             FROM conversation_attachments a WHERE a.message_id = m.id
           ) att ON true
          WHERE m.id = $2`,
        [organizationId, id],
      );
      const row = rows[0];
      return row ? toMessage(row) : null;
    },

    async listMessages(organizationId, conversationId): Promise<ChatMessage[]> {
      const { rows } = await pool.query<MessageRow>(
        `SELECT ${MESSAGE_COLUMNS_WITH_ATTACHMENTS}, ${MESSAGE_AUTHOR_SELECT}
         FROM chat_messages m
         JOIN conversations c ON c.id = m.conversation_id AND c.organization_id = $1
         ${MESSAGE_AUTHOR_JOIN}
         LEFT JOIN LATERAL (
           SELECT json_agg(json_build_object(
             'id', a.id, 'conversationId', a.conversation_id, 'messageId', a.message_id,
             'fieldName', a.field_name, 'fieldLabel', a.field_label,
             'originalName', a.original_name, 'mime', a.mime,
             'sizeBytes', a.size_bytes, 'createdAt', a.created_at
           ) ORDER BY a.created_at) AS items
           FROM conversation_attachments a WHERE a.message_id = m.id
         ) att ON true
         WHERE m.conversation_id = $2
         ORDER BY m.created_at ASC`,
        [organizationId, conversationId],
      );
      return rows.map((row) => toMessage(row));
    },

    async listRecentMessages(organizationId, conversationId, limit): Promise<ChatMessage[]> {
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) return [];
      const { rows } = await pool.query<MessageRow>(
        `SELECT ${MESSAGE_COLUMNS_WITH_ATTACHMENTS}, ${MESSAGE_AUTHOR_SELECT}
         FROM chat_messages m
         JOIN conversations c ON c.id = m.conversation_id AND c.organization_id = $1
         ${MESSAGE_AUTHOR_JOIN}
         LEFT JOIN LATERAL (
           SELECT json_agg(json_build_object(
             'id', a.id, 'conversationId', a.conversation_id, 'messageId', a.message_id,
             'fieldName', a.field_name, 'fieldLabel', a.field_label,
             'originalName', a.original_name, 'mime', a.mime,
             'sizeBytes', a.size_bytes, 'createdAt', a.created_at
           ) ORDER BY a.created_at) AS items
           FROM conversation_attachments a WHERE a.message_id = m.id
         ) att ON true
         WHERE m.conversation_id = $2
         ORDER BY m.created_at DESC LIMIT $3`,
        [organizationId, conversationId, limit],
      );
      return rows.reverse().map((row) => toMessage(row));
    },

    async listMessagesAfter(organizationId, conversationId, after): Promise<ChatMessage[]> {
      const params: unknown[] = [organizationId, conversationId];
      let afterClause = "";
      if (after !== null) {
        params.push(after);
        afterClause = `AND m.updated_at >= $${params.length}`;
      }
      const { rows } = await pool.query<MessageRow>(
        `SELECT ${MESSAGE_COLUMNS_WITH_ATTACHMENTS}, ${MESSAGE_AUTHOR_SELECT}
         FROM chat_messages m
         JOIN conversations c ON c.id = m.conversation_id AND c.organization_id = $1
         ${MESSAGE_AUTHOR_JOIN}
         LEFT JOIN LATERAL (
           SELECT json_agg(json_build_object(
             'id', a.id, 'conversationId', a.conversation_id, 'messageId', a.message_id,
             'fieldName', a.field_name, 'fieldLabel', a.field_label,
             'originalName', a.original_name, 'mime', a.mime,
             'sizeBytes', a.size_bytes, 'createdAt', a.created_at
           ) ORDER BY a.created_at) AS items
           FROM conversation_attachments a WHERE a.message_id = m.id
         ) att ON true
         WHERE m.conversation_id = $2 ${afterClause}
         ORDER BY m.updated_at ASC, m.id ASC`,
        params,
      );
      return rows.map((row) => toMessage(row));
    },

    async setMessageMedias(organizationId, messageId, medias): Promise<ChatMessage | null> {
      const { rows } = await pool.query<MessageRow>(
        `UPDATE chat_messages m SET medias = $1, updated_at = now()
          FROM conversations c
          WHERE m.id = $2 AND m.conversation_id = c.id AND c.organization_id = $3
          RETURNING ${MESSAGE_COLUMNS_M}`,
        [JSON.stringify(medias), messageId, organizationId],
      );
      const row = rows[0];
      return row ? toMessage(row) : null;
    },

    async claimSourceEnrichment(organizationId, conversationId, messageId, pending, claimed) {
      if (
        pending.search === undefined ||
        pending.search.claim !== undefined ||
        claimed.search?.claim === undefined
      )
        return false;
      const result = await pool.query(
        `UPDATE chat_messages m SET blocks = (
           SELECT COALESCE(jsonb_agg(CASE WHEN entry = $4::jsonb THEN $5::jsonb ELSE entry END ORDER BY ord), '[]'::jsonb)
           FROM jsonb_array_elements(m.blocks) WITH ORDINALITY AS e(entry, ord)
         ), updated_at = now() FROM conversations c, chat_links l, organizations o
         WHERE m.id = $3 AND m.conversation_id = $2 AND c.id = m.conversation_id
           AND m.role = 'assistant' AND c.organization_id = $1 AND c.intervention_mode = 'ai' AND NOT c.archivee
           AND l.id = c.link_id AND l.organization_id = $1 AND o.id = $1
           AND l.actif AND (l.expires_at IS NULL OR l.expires_at > now()) AND o.suspended_at IS NULL
           AND l.current_config_id::text = $6 AND extract(epoch FROM clock_timestamp()) * 1000 < $7::bigint
           AND EXISTS (SELECT 1 FROM jsonb_array_elements(m.blocks) AS p(entry) WHERE entry = $4::jsonb)`,
        [
          organizationId,
          conversationId,
          messageId,
          JSON.stringify(pending),
          JSON.stringify(claimed),
          pending.configId,
          pending.search.expiresAt,
        ],
      );
      return result.rowCount === 1;
    },

    async completeSourceEnrichment(
      organizationId,
      conversationId,
      messageId,
      pending,
      blocks,
      guards,
    ) {
      // Le marqueur pending exact est consommé atomiquement. Les blocs déjà
      // publics et les autres mises à jour (médias, pièces jointes) sont conservés.
      const result = await pool.query(
        `UPDATE chat_messages m SET blocks = (
            SELECT COALESCE(jsonb_agg(entry ORDER BY ord), '[]'::jsonb)
            FROM jsonb_array_elements(m.blocks) WITH ORDINALITY AS e(entry, ord)
            WHERE entry <> $4::jsonb
          ) || $5::jsonb, updated_at = now()
          FROM conversations c, chat_links l, organizations o
          WHERE m.id = $3 AND m.conversation_id = $2 AND c.id = m.conversation_id
            AND m.role = 'assistant' AND c.organization_id = $1
            AND l.id = c.link_id AND l.organization_id = $1 AND o.id = $1
            AND l.actif AND (l.expires_at IS NULL OR l.expires_at > now()) AND o.suspended_at IS NULL
            AND (
              jsonb_array_length($5::jsonb) = 1 OR (
                l.current_config_id::text = $6 AND c.intervention_mode = 'ai' AND NOT c.archivee
                AND (NOT ($4::jsonb ? 'search') OR extract(epoch FROM clock_timestamp()) * 1000 < ($4::jsonb #>> '{search,expiresAt}')::bigint)
                AND jsonb_array_length($7::jsonb) > 0
                AND NOT EXISTS (
                  SELECT 1 FROM jsonb_to_recordset($7::jsonb) AS g(id text, "modelId" text, data jsonb)
                  WHERE NOT EXISTS (
                    SELECT 1 FROM fiches f JOIN fiche_collectes fm ON fm.id = f.fiche_collecte_id
                    WHERE f.id::text = g.id AND fm.id::text = g."modelId"
                      AND f.organization_id = $1 AND fm.organization_id = $1
                      AND NOT f.archivee AND f.data = g.data
                      AND (
                        f.scope_mode = 'global'
                        OR (f.scope_mode = 'inherit' AND (fm.scope_mode = 'global' OR l.id = ANY(fm.chat_link_ids)))
                        OR (f.scope_mode = 'restricted' AND EXISTS (
                          SELECT 1 FROM fiche_chat_links fs WHERE fs.fiche_id = f.id
                            AND fs.organization_id = $1 AND fs.chat_link_id = l.id
                        ))
                      )
                  )
                )
                AND NOT EXISTS (
                  SELECT 1 FROM jsonb_to_recordset($8::jsonb) AS g(id text, version integer)
                  WHERE NOT EXISTS (SELECT 1 FROM fiche_collectes fm WHERE fm.id::text = g.id AND fm.organization_id = $1 AND fm.version = g.version)
                )
              )
            )
            AND EXISTS (SELECT 1 FROM jsonb_array_elements(m.blocks) AS p(entry) WHERE entry = $4::jsonb)`,
        [
          organizationId,
          conversationId,
          messageId,
          JSON.stringify(pending),
          JSON.stringify(blocks),
          pending.configId,
          JSON.stringify(guards.sources),
          JSON.stringify(guards.models),
        ],
      );
      // En cas de course, renvoyer la version persistée par le gagnant.
      if (result.rowCount === 0) return null;
      return this.findMessage(organizationId, messageId);
    },

    async listByLink(organizationId, linkId): Promise<Conversation[]> {
      const { rows } = await pool.query<ConversationRow>(
        `SELECT ${CONVERSATION_COLUMNS}
         FROM conversations
         WHERE organization_id = $1 AND link_id = $2
         ORDER BY created_at DESC`,
        [organizationId, linkId],
      );
      return rows.map((row) => toConversation(row));
    },
  };
}
