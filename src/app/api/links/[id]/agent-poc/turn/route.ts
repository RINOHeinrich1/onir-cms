import { NextResponse } from "next/server";
import { errorResponse } from "@/app/api/_lib/errors";
import { readJsonObject } from "@/app/api/_lib/http";
import { requireRole } from "@/app/api/_lib/require-user";
import { ValidationError } from "@/application/errors";
import {
  answerConversationTurn,
  classifyConversationTurn,
} from "@/application/use-cases/visual-templates/agent-poc/conversation-turn";
import { pgAiClientFactory } from "@/infrastructure/ai/ai-client-factory";
import { getPool } from "@/infrastructure/db/pool";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "links:update");
    await context.params;
    const body = (await readJsonObject(request)) ?? {};
    const text = typeof body.request === "string" ? body.request.trim() : "";
    if (text === "") throw new ValidationError("Message requis");
    const missionStatus = typeof body.missionStatus === "string" ? body.missionStatus : undefined;
    const input = {
      request: text,
      ...(body.history === undefined ? {} : { history: body.history }),
      ...(missionStatus === undefined ? {} : { missionStatus }),
      ...(body.pendingInteraction === undefined
        ? {}
        : { pendingInteraction: body.pendingInteraction }),
      ...(body.lastAttempt === undefined ? {} : { lastAttempt: body.lastAttempt }),
      ...(body.observation === undefined ? {} : { observation: body.observation }),
      ...(body.memory === undefined ? {} : { memory: body.memory }),
    };
    const deps = { aiFactory: pgAiClientFactory(getPool()) };
    const decision = await classifyConversationTurn(deps, actor, input);
    if (decision.mode === "execute") {
      return NextResponse.json({ decision, message: null });
    }
    const message = await answerConversationTurn(deps, actor, {
      ...input,
      mode: decision.mode,
    });
    return NextResponse.json({ decision, message });
  } catch (error) {
    return errorResponse(error);
  }
}
