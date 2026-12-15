import { NextResponse } from "next/server";
import { NotFoundError, ValidationError } from "@/application/errors";
import { pgAppUserAuthRepository } from "@/infrastructure/db/app-user-auth-repository";
import { getPool } from "@/infrastructure/db/pool";
import { errorResponse } from "../../_lib/errors";
import { readJsonObject } from "../../_lib/http";
import { requireRole } from "../../_lib/require-user";

export const dynamic = "force-dynamic";

/** PATCH /api/app-user-registrations/[id] — activation/désactivation/expiration admin. */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "app_users:update");
    const organizationId = actor.organizationId;
    if (organizationId === null) throw new NotFoundError("Organisation introuvable");
    const { id } = await context.params;
    const body = await readJsonObject(request);
    if (body === null) return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
    const patch: {
      active?: boolean;
      expiresAt?: string | null;
      activatedAt?: string | null;
      deactivatedAt?: string | null;
    } = {};
    if ("active" in body) {
      if (typeof body.active !== "boolean") throw new ValidationError("État d’activation invalide");
      patch.active = body.active;
      patch.activatedAt = body.active ? new Date().toISOString() : null;
      patch.deactivatedAt = body.active ? null : new Date().toISOString();
    }
    if ("expiresAt" in body) {
      if (body.expiresAt === null || body.expiresAt === "") {
        patch.expiresAt = null;
      } else if (typeof body.expiresAt === "string") {
        const parsed = new Date(body.expiresAt);
        if (Number.isNaN(parsed.getTime())) throw new ValidationError("Date d’expiration invalide");
        patch.expiresAt = parsed.toISOString();
      } else {
        throw new ValidationError("Date d’expiration invalide");
      }
    }
    const pool = getPool();
    const repo = pgAppUserAuthRepository(pool);
    const current = await repo.findRegistrationById(organizationId, id);
    if (current === null) throw new NotFoundError("Inscription introuvable");
    const updated = await repo.updateRegistration(organizationId, id, patch);
    if (updated === null) throw new NotFoundError("Inscription introuvable");
    if (
      updated.active === false ||
      (updated.expiresAt !== null && new Date(updated.expiresAt).getTime() <= Date.now())
    ) {
      await repo.revokeSessionsForAppUser(
        organizationId,
        updated.appUserId,
        updated.linkId,
        new Date().toISOString(),
      );
    }
    return NextResponse.json({ registration: updated });
  } catch (error) {
    return errorResponse(error);
  }
}
