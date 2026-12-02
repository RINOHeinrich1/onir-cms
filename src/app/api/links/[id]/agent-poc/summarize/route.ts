import { NextResponse } from "next/server";
import { errorResponse } from "@/app/api/_lib/errors";
import { readJsonObject } from "@/app/api/_lib/http";
import { requireRole } from "@/app/api/_lib/require-user";
import { organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import { addTokenUsage, emptyTokenUsage } from "@/application/use-cases/ai/token-usage";
import type { ConversationContextSummary } from "@/application/use-cases/visual-templates/agent-poc/conversation-summary";
import { summarizeConversation } from "@/application/use-cases/visual-templates/agent-poc/summarize-conversation";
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
    const body = await readJsonObject(request);
    if (body === null) throw new ValidationError("Requête invalide");
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const previousSummary =
      body.previousSummary !== null &&
      typeof body.previousSummary === "object" &&
      !Array.isArray(body.previousSummary)
        ? (body.previousSummary as ConversationContextSummary)
        : null;
    const client = await pgAiClientFactory(getPool()).forTarget(
      {
        organizationId: organizationOf(actor),
        aiProviderId: null,
        aiModel: null,
      },
      "assistant",
    );
    let usage = emptyTokenUsage();
    const summary = await summarizeConversation(client, {
      messages,
      previousSummary,
      onUsage: (entry) => {
        usage = addTokenUsage(usage, entry);
      },
    });
    return NextResponse.json({ summary, usage });
  } catch (error) {
    return errorResponse(error);
  }
}
