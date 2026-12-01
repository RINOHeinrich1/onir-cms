import { NextResponse } from "next/server";
import { errorResponse } from "@/app/api/_lib/errors";
import { readJsonObject } from "@/app/api/_lib/http";
import { requireRole } from "@/app/api/_lib/require-user";
import { organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import { addTokenUsage, emptyTokenUsage } from "@/application/use-cases/ai/token-usage";
import {
  activeMission,
  migrateAgentPocState,
  upsertMission,
} from "@/application/use-cases/visual-templates/agent-poc/agent-conversation";
import { decomposeMission } from "@/application/use-cases/visual-templates/agent-poc/decompose-mission";
import { createMissionProgress } from "@/application/use-cases/visual-templates/agent-poc/mission-objective";
import {
  analysisContextSummary,
  buildTemplateAnalysisContext,
} from "@/application/use-cases/visual-templates/template-analysis-context";
import { buildTemplateCapabilities } from "@/application/use-cases/visual-templates/template-capabilities";
import { pgAiClientFactory } from "@/infrastructure/ai/ai-client-factory";
import { getPool } from "@/infrastructure/db/pool";
import { pgTemplateEditSessionRepository } from "@/infrastructure/db/template-edit-session-repository";
import {
  loadTemplateEditContext,
  paramsFrom,
  surfaceFrom,
  templateSkillLoaderFor,
} from "../../ai-edit/context";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

type RouteContext = { params: Promise<{ id: string }> };

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string" && entry.trim() !== "")
    : [];
}

export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "links:update");
    const { id } = await context.params;
    const body = (await readJsonObject(request)) ?? {};
    const goal = typeof body.goal === "string" ? body.goal.trim() : "";
    if (goal === "") throw new ValidationError("goal requis");
    const pool = getPool();
    const loaded = await loadTemplateEditContext(pool, actor, id, surfaceFrom(body.surface));
    const values = paramsFrom(body.params, loaded.workingParams, loaded);
    const capabilities = buildTemplateCapabilities(loaded.editor, loaded.schema, values);
    const skills = await templateSkillLoaderFor(pool).load(
      loaded.templateId,
      loaded.templateVersion,
    );
    const analysisContext = buildTemplateAnalysisContext({
      templateId: loaded.templateId,
      templateVersion: loaded.templateVersion,
      schema: loaded.schema,
      values,
      capabilities,
      skills,
    });
    let usage = emptyTokenUsage();
    const decomposition = await decomposeMission({ aiFactory: pgAiClientFactory(pool) }, actor, {
      goal,
      constraints: strings(body.constraints),
      analysisContext,
      ...(body.observation === undefined ? {} : { observation: body.observation }),
      ...(body.history === undefined ? {} : { history: body.history }),
      ...(body.memory === undefined ? {} : { memory: body.memory }),
      signal: request.signal,
      onUsage: (entry) => {
        usage = addTokenUsage(usage, entry);
      },
    });
    const missionProgress = createMissionProgress(goal, strings(body.constraints), decomposition);
    const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
    if (sessionId !== "") {
      const sessions = pgTemplateEditSessionRepository(pool);
      const session = await sessions.find(organizationOf(actor), id, sessionId);
      if (session === null) throw new ValidationError("Session introuvable");
      const state = migrateAgentPocState(session.state.agentPoc);
      if (state === null) throw new ValidationError("État de conversation invalide");
      const mission = activeMission(state.conversation);
      if (mission === null) throw new ValidationError("Aucune mission active");
      const saved = await sessions.save(organizationOf(actor), id, sessionId, {
        ...session.state,
        agentPoc: {
          ...state,
          conversation: upsertMission(state.conversation, {
            ...mission,
            missionProgress,
            missionObjectives: decomposition.objectives,
            updatedAt: new Date().toISOString(),
          }),
        },
      });
      if (saved === null) throw new ValidationError("Session introuvable");
    }
    return NextResponse.json({
      decomposition,
      missionProgress,
      analysisContext,
      analysisSummary: analysisContextSummary(analysisContext),
      usage,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
