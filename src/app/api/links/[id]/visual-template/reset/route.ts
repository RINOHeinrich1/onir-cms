import { NextResponse } from "next/server";
import { errorResponse } from "@/app/api/_lib/errors";
import { readJsonObject } from "@/app/api/_lib/http";
import { requireRole } from "@/app/api/_lib/require-user";
import { organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import { migrateAgentPocState } from "@/application/use-cases/visual-templates/agent-poc/agent-conversation";
import { hashAgentState } from "@/application/use-cases/visual-templates/agent-poc/agent-observation";
import { channelsForLink } from "@/domain/entities/chat";
import { mergeTemplateParams } from "@/domain/template-params";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { getPool } from "@/infrastructure/db/pool";
import { pgPreviewSessionRepository } from "@/infrastructure/db/preview-session-repository";
import { pgTemplateEditSessionRepository } from "@/infrastructure/db/template-edit-session-repository";
import { pgVisualTemplateRepository } from "@/infrastructure/db/visual-template-repository";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "links:update");
    const { id } = await context.params;
    const body = (await readJsonObject(request)) ?? {};
    const surface = body.surface === "widget" ? "widget" : "page";
    const organizationId = organizationOf(actor);
    const pool = getPool();
    const links = pgChatLinkRepository(pool);
    const link = await links.findById(organizationId, id);
    if (link === null) throw new ValidationError("Lien introuvable");
    const channels = channelsForLink(link);
    const channel = channels[surface];
    if (channel.visualTemplateId === null || channel.visualTemplateVersion === null) {
      throw new ValidationError("Aucun template visuel rattaché à cette surface");
    }
    const version = await pgVisualTemplateRepository(pool).findVersion(
      channel.visualTemplateId,
      channel.visualTemplateVersion,
    );
    if (version === null) throw new ValidationError("Version de template introuvable");
    const defaults = mergeTemplateParams(
      version.manifest.params,
      version.manifest.params,
      {},
    ).values;
    const nextChannels = {
      ...channels,
      [surface]: {
        ...channel,
        visualTemplateParams: defaults,
        visualTemplateConfig: {},
      },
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
    if (updated === null) throw new ValidationError("Lien introuvable");

    await pgPreviewSessionRepository(pool).deleteByLinkSurface(organizationId, id, surface);
    const sessions = pgTemplateEditSessionRepository(pool);
    const requestedSessionId = typeof body.sessionId === "string" ? body.sessionId : "";
    const session =
      requestedSessionId !== ""
        ? await sessions.find(organizationId, id, requestedSessionId)
        : await sessions.findActive(organizationId, id, surface, actor.id);
    if (session !== null) {
      const state = migrateAgentPocState(session.state.agentPoc);
      if (state !== null) {
        const now = new Date().toISOString();
        const revisionId = `reset-${Date.now()}`;
        const stateHash = hashAgentState(defaults);
        const conversation = {
          ...state.conversation,
          acceptedValues: defaults,
          acceptedHash: stateHash,
          currentRevisionId: revisionId,
          revisions: [
            {
              id: revisionId,
              label: "Réinitialisation aux valeurs par défaut",
              createdAt: now,
              values: defaults,
              stateHash,
            },
          ],
          knowledge: [],
          activeMissionId: null,
          missions: [],
        };
        await sessions.save(organizationId, id, session.id, {
          ...session.state,
          agentPoc: { ...state, stateVersion: state.stateVersion + 1, conversation },
        });
      }
    }

    return NextResponse.json({ ok: true, surface, stateHash: hashAgentState(defaults) });
  } catch (error) {
    return errorResponse(error);
  }
}
