import { NextResponse } from "next/server";
import { errorResponse } from "@/app/api/_lib/errors";
import { readJsonObject } from "@/app/api/_lib/http";
import { requireRole } from "@/app/api/_lib/require-user";
import { organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import {
  activeMission,
  migrateAgentPocState,
} from "@/application/use-cases/visual-templates/agent-poc/agent-conversation";
import { validateMission } from "@/application/use-cases/visual-templates/agent-poc/validate-mission";
import { getPool } from "@/infrastructure/db/pool";
import { pgTemplateEditSessionRepository } from "@/infrastructure/db/template-edit-session-repository";
import { loadTemplateEditContext, paramsFrom, surfaceFrom } from "../../ai-edit/context";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "links:update");
    const { id } = await context.params;
    const body = (await readJsonObject(request)) ?? {};
    const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
    if (sessionId === "") throw new ValidationError("sessionId requis");
    const pool = getPool();
    const sessions = pgTemplateEditSessionRepository(pool);
    const session = await sessions.find(organizationOf(actor), id, sessionId);
    if (session === null) throw new ValidationError("Session introuvable");
    const state = migrateAgentPocState(session.state.agentPoc);
    if (state === null) throw new ValidationError("Aucune mission à valider");
    const mission = activeMission(state.conversation);
    const progress = mission?.missionProgress;
    const objectives = mission?.missionObjectives;
    if (mission === null || progress === undefined || objectives === undefined) {
      throw new ValidationError("Aucune mission à valider");
    }
    const loaded = await loadTemplateEditContext(pool, actor, id, surfaceFrom(body.surface));
    const values = paramsFrom(state.conversation.acceptedValues, loaded.workingParams, loaded);
    const report = validateMission({
      missionId: mission.id,
      goal: progress.goal,
      progress,
      objectives,
      values,
      editor: loaded.editor,
      schema: loaded.schema,
      ...(state.conversation.acceptedHash === null
        ? {}
        : { stateHash: state.conversation.acceptedHash }),
      ...(body.inconsistent === true ? { inconsistent: true } : {}),
      ...(body.verificationAvailable === false ? { verificationAvailable: false } : {}),
    });
    return NextResponse.json({ report });
  } catch (error) {
    return errorResponse(error);
  }
}
