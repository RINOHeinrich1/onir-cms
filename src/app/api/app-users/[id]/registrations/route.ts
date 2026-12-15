import { NextResponse } from "next/server";
import { NotFoundError, ValidationError } from "@/application/errors";
import { pgAppUserAuthRepository } from "@/infrastructure/db/app-user-auth-repository";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { getPool } from "@/infrastructure/db/pool";
import { errorResponse } from "../../../_lib/errors";
import { requireRole } from "../../../_lib/require-user";

export const dynamic = "force-dynamic";

/** GET /api/app-users/[id]/registrations — inscriptions de l’utilisateur (admin). */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "app_users:update");
    const organizationId = actor.organizationId;
    if (organizationId === null) throw new NotFoundError("Organisation introuvable");
    const { id } = await context.params;
    if (id.trim() === "") throw new ValidationError("Utilisateur manquant");
    const pool = getPool();
    const [registrations, links] = await Promise.all([
      pgAppUserAuthRepository(pool).listRegistrations(organizationId, { appUserId: id }),
      pgChatLinkRepository(pool).list(organizationId),
    ]);
    const labels = new Map(links.map((link) => [link.id, link.label]));
    return NextResponse.json({
      registrations: registrations.map((registration) => ({
        ...registration,
        linkLabel: labels.get(registration.linkId) ?? "Application",
      })),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
