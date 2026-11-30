import { NextResponse } from "next/server";
import { errorResponse } from "@/app/api/_lib/errors";
import { readJsonObject } from "@/app/api/_lib/http";
import { requireRole } from "@/app/api/_lib/require-user";
import { organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import type {
  MissionObjective,
  MissionProgress,
} from "@/application/use-cases/visual-templates/agent-poc/mission-objective";
import { validateMission } from "@/application/use-cases/visual-templates/agent-poc/validate-mission";
import { getPool } from "@/infrastructure/db/pool";
import { pgTemplateEditSessionRepository } from "@/infrastructure/db/template-edit-session-repository";
import { loadTemplateEditContext, paramsFrom, surfaceFrom } from "../../ai-edit/context";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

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
    const agentPoc = record(session.state.agentPoc);
    const progress = agentPoc?.missionProgress as MissionProgress | undefined;
    const objectives = agentPoc?.missionObjectives as MissionObjective[] | undefined;
    if (progress === undefined || objectives === undefined) {
      throw new ValidationError("Aucune mission à valider");
    }
    const loaded = await loadTemplateEditContext(pool, actor, id, surfaceFrom(body.surface));
    const values = paramsFrom(agentPoc?.acceptedValues, loaded.workingParams, loaded);
    const report = validateMission({
      missionId: sessionId,
      goal: progress.goal,
      progress,
      objectives,
      values,
      editor: loaded.editor,
      schema: loaded.schema,
      ...(typeof agentPoc?.acceptedHash === "string" ? { stateHash: agentPoc.acceptedHash } : {}),
      ...(body.inconsistent === true ? { inconsistent: true } : {}),
      ...(body.verificationAvailable === false ? { verificationAvailable: false } : {}),
    });
    return NextResponse.json({ report });
  } catch (error) {
    return errorResponse(error);
  }
}
