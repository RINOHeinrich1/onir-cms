import { NextResponse } from "next/server";
import { errorResponse } from "@/app/api/_lib/errors";
import { requireRole } from "@/app/api/_lib/require-user";
import { organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import {
  activeMission,
  migrateAgentPocState,
} from "@/application/use-cases/visual-templates/agent-poc/agent-conversation";
import type { TemplateEditSession } from "@/domain/template-edit-session";
import { getPool } from "@/infrastructure/db/pool";
import { pgTemplateEditSessionRepository } from "@/infrastructure/db/template-edit-session-repository";
import { surfaceFrom } from "../../ai-edit/context";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

function summary(session: TemplateEditSession) {
  const state = migrateAgentPocState(session.state.agentPoc);
  const mission = state === null ? null : activeMission(state.conversation);
  const messages = state?.conversation.messages ?? [];
  const firstUser = messages.find(
    (message) =>
      message !== null &&
      typeof message === "object" &&
      (message as Record<string, unknown>).role === "user" &&
      typeof (message as Record<string, unknown>).content === "string",
  ) as { content?: string } | undefined;
  const title =
    mission?.goal.trim() ||
    firstUser?.content?.trim() ||
    session.state.messages.find((message) => message.role === "user")?.content.trim() ||
    "Conversation sans titre";
  return {
    id: session.id,
    status: session.status,
    title: title.slice(0, 120),
    surface: session.surface,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    messageCount: state?.conversation.messages.length ?? session.state.messages.length,
    activeMissionId: mission?.id ?? null,
    missionStatus: mission?.status ?? null,
  };
}

export async function GET(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "links:update");
    const { id } = await context.params;
    const url = new URL(request.url);
    const surface = surfaceFrom(url.searchParams.get("surface"));
    if (surface === null) throw new ValidationError("surface requise");
    const sessions = pgTemplateEditSessionRepository(getPool());
    const rows = await sessions.list(organizationOf(actor), id, surface, actor.id, 50);
    return NextResponse.json({ sessions: rows.map(summary) });
  } catch (error) {
    return errorResponse(error);
  }
}
