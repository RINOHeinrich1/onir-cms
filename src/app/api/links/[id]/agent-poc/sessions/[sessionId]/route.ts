import { NextResponse } from "next/server";
import { errorResponse } from "@/app/api/_lib/errors";
import { requireRole } from "@/app/api/_lib/require-user";
import { organizationOf } from "@/application/actor";
import { ConflictError, ForbiddenError, NotFoundError } from "@/application/errors";
import {
  activeMission,
  migrateAgentPocState,
} from "@/application/use-cases/visual-templates/agent-poc/agent-conversation";
import { getPool } from "@/infrastructure/db/pool";
import { pgTemplateEditSessionRepository } from "@/infrastructure/db/template-edit-session-repository";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string; sessionId: string }> };

export async function DELETE(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "links:update");
    const { id, sessionId } = await context.params;
    const sessions = pgTemplateEditSessionRepository(getPool());
    const organizationId = organizationOf(actor);
    const session = await sessions.find(organizationId, id, sessionId);
    if (session === null) throw new NotFoundError("Conversation introuvable");
    if (session.createdBy !== null && session.createdBy !== actor.id) {
      throw new ForbiddenError("Cette conversation appartient à un autre utilisateur");
    }
    const state = migrateAgentPocState(session.state.agentPoc);
    const mission = state === null ? null : activeMission(state.conversation);
    if (mission?.lease !== undefined && Date.parse(mission.lease.expiresAt) > Date.now()) {
      throw new ConflictError("Une exécution est encore active sur cette conversation");
    }
    const deleted = await sessions.delete(organizationId, id, sessionId);
    if (!deleted) throw new NotFoundError("Conversation introuvable");
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
