import { NextResponse } from "next/server";
import { type Actor, assertCan } from "@/application/actor";
import { AppError, ForbiddenError, ValidationError } from "@/application/errors";
import type { Session } from "@/application/ports/session-repository";
import { InvalidProjectFramingError } from "@/application/use-cases/project-bundle/frame-project-brief";
import { repairPayload } from "@/domain/project-ai-repair";
import { readCatalogBody } from "./project-template-catalog-body";
import { type RequestSession, requireUser } from "./require-user";

export const projectCreationHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

export async function authorizeProjectCreation(
  request: Request,
): Promise<{ actor: Actor; session: Session }> {
  const site = request.headers.get("sec-fetch-site");
  if (site === "cross-site" || site === "same-site") throw new ForbiddenError();
  const current: RequestSession = await requireUser(request);
  assertCan(current.actor, "links:create");
  assertCan(current.actor, "project:read");
  assertCan(current.actor, "project:write");
  return { actor: current.actor, session: current.session };
}

export async function readProjectCreationBody(request: Request): Promise<unknown> {
  try {
    return await readCatalogBody(request);
  } catch (error) {
    if (error instanceof ValidationError)
      throw new ValidationError("Corps de requête invalide ou trop volumineux.");
    throw error;
  }
}

export function projectCreationError(error: unknown): NextResponse {
  if (error instanceof InvalidProjectFramingError) {
    return NextResponse.json(
      { code: "invalid_project_framing", error: error.message },
      { status: error.status, headers: projectCreationHeaders },
    );
  }
  const status = error instanceof AppError ? error.status : 500;
  const message =
    error instanceof AppError && error.status < 500
      ? error.message
      : "Opération de création impossible. Réessayez ou rechargez le parcours.";
  const repair = repairPayload(error);
  return NextResponse.json(
    { error: message, ...(repair === undefined ? {} : { repair }) },
    {
      status,
      headers: {
        ...projectCreationHeaders,
        ...(status === 503 ? { "Retry-After": "5" } : {}),
      },
    },
  );
}
