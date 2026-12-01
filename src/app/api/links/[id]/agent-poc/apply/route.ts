import { NextResponse } from "next/server";
import { errorResponse } from "@/app/api/_lib/errors";
import { readJsonObject } from "@/app/api/_lib/http";
import { requireRole } from "@/app/api/_lib/require-user";
import { organizationOf } from "@/application/actor";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/application/errors";
import {
  activeMission,
  migrateAgentPocState,
} from "@/application/use-cases/visual-templates/agent-poc/agent-conversation";
import { channelsForLink } from "@/domain/entities/chat";
import { normalizeTemplateParamValuesStrict } from "@/domain/template-params";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { getPool } from "@/infrastructure/db/pool";
import { pgPreviewSessionRepository } from "@/infrastructure/db/preview-session-repository";
import { pgTemplateEditAuditRepository } from "@/infrastructure/db/template-edit-audit-repository";
import { pgTemplateEditSessionRepository } from "@/infrastructure/db/template-edit-session-repository";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "links:update");
    const { id } = await context.params;
    const body = (await readJsonObject(request)) ?? {};
    const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
    const surface = body.surface === "widget" ? "widget" : "page";
    if (sessionId === "") throw new ValidationError("sessionId requis");
    const organizationId = organizationOf(actor);
    const pool = getPool();
    const sessions = pgTemplateEditSessionRepository(pool);
    const session = await sessions.find(organizationId, id, sessionId);
    if (session === null) throw new NotFoundError("Conversation introuvable");
    if (session.createdBy !== null && session.createdBy !== actor.id) {
      throw new ForbiddenError("Cette conversation appartient à un autre utilisateur");
    }
    const state = migrateAgentPocState(session.state.agentPoc);
    if (state === null) throw new ValidationError("État de conversation invalide");
    const mission = activeMission(state.conversation);
    if (mission?.lease !== undefined && Date.parse(mission.lease.expiresAt) > Date.now()) {
      throw new ConflictError("Une exécution est encore active sur cette conversation");
    }
    const normalized = normalizeTemplateParamValuesStrict(state.conversation.acceptedValues);
    if (!normalized.ok) {
      throw new ValidationError(
        normalized.errors.map((entry) => `${entry.field} : ${entry.message}`).join(" ; "),
      );
    }
    const links = pgChatLinkRepository(pool);
    const link = await links.findById(organizationId, id);
    if (link === null) throw new NotFoundError("Lien introuvable");
    const channels = channelsForLink(link);
    const channel = channels[surface];
    const nextChannels = {
      ...channels,
      [surface]: { ...channel, visualTemplateParams: normalized.value },
    };
    const quotas = link.quotas;
    const updated = await links.updateDetails(organizationId, id, {
      label: link.label,
      expiresAt: link.expiresAt,
      sources: link.sources,
      userStateEnabled: link.userStateEnabled,
      channels: nextChannels,
      aiProviderId: link.aiProviderId,
      aiModel: link.aiModel,
      ...(quotas === undefined
        ? {}
        : {
            maxFiches: quotas.maxFiches,
            maxTokens: quotas.maxTokens,
            tokenResetMode: quotas.tokenResetMode,
            tokenResetDays: quotas.tokenResetDays,
          }),
    });
    if (updated === null) throw new NotFoundError("Lien introuvable");
    const invalidated = await pgPreviewSessionRepository(pool).deleteByLinkSurface(
      organizationId,
      id,
      surface,
    );
    await pgTemplateEditAuditRepository(pool).record({
      organizationId,
      linkId: id,
      sessionId,
      actorId: actor.id,
      event: "link_saved",
      stage: "agent_poc_apply",
      content: "Application globale des paramètres acceptés de la conversation.",
      operations: [{ op: "applyConversation", surface, sessionId }],
      beforeHash: null,
      afterHash: state.conversation.acceptedHash,
      templateId: channel.visualTemplateId,
      templateVersion: channel.visualTemplateVersion,
      metadata: {
        surface,
        invalidatedPreviews: invalidated,
        source: "agent_poc_conversation",
        stateHash: state.conversation.acceptedHash,
      },
    });
    return NextResponse.json({
      ok: true,
      surface,
      stateHash: state.conversation.acceptedHash,
      invalidatedPreviews: invalidated,
      appliedAt: new Date().toISOString(),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
