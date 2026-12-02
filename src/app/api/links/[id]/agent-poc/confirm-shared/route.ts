import { NextResponse } from "next/server";
import { errorResponse } from "@/app/api/_lib/errors";
import { readJsonObject } from "@/app/api/_lib/http";
import { requireRole } from "@/app/api/_lib/require-user";
import { organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import { callStructuredAi } from "@/application/use-cases/chatbots/structured-ai-call";
import { pgAiClientFactory } from "@/infrastructure/ai/ai-client-factory";
import { getPool } from "@/infrastructure/db/pool";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "links:update");
    await context.params;
    const body = await readJsonObject(request);
    if (body === null) throw new ValidationError("Requête invalide");
    const warnings = Array.isArray(body.warnings)
      ? body.warnings.filter((entry): entry is string => typeof entry === "string")
      : [];
    if (warnings.length === 0) throw new ValidationError("Aucun impact partagé à confirmer");
    const client = await pgAiClientFactory(getPool()).forTarget(
      {
        organizationId: organizationOf(actor),
        aiProviderId: null,
        aiModel: null,
      },
      "assistant",
    );
    const source = await callStructuredAi(client, {
      system: [
        "Reformule une confirmation utilisateur pour une modification de template.",
        "Explique clairement quels éléments partagés risquent d’être modifiés et pourquoi.",
        "Termine par une question de confirmation oui/non.",
        'Réponds en JSON : {"message":"..."}',
      ].join("\n"),
      user: JSON.stringify({
        request: typeof body.request === "string" ? body.request : "",
        warnings,
      }).slice(0, 20_000),
    });
    return NextResponse.json({
      message:
        typeof source.message === "string" && source.message.trim() !== ""
          ? source.message.trim()
          : warnings.join("\n"),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
