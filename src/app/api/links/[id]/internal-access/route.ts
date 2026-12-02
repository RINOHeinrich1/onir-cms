import { NextResponse } from "next/server";
import { NotFoundError, ValidationError } from "@/application/errors";
import { channelsForLink } from "@/domain/entities/chat";
import { isRole, ROLE_LABELS } from "@/domain/entities/user";
import { can } from "@/domain/rbac";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgInternalChatAccessRepository } from "@/infrastructure/db/internal-chat-access-repository";
import { pgMembershipRepository } from "@/infrastructure/db/membership-repository";
import { getPool } from "@/infrastructure/db/pool";
import { pgUserRepository } from "@/infrastructure/db/user-repository";
import { errorResponse } from "../../../_lib/errors";
import { readJsonObject } from "../../../_lib/http";
import { requireRole } from "../../../_lib/require-user";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

async function internalLink(linkId: string, organizationId: string) {
  const link = await pgChatLinkRepository(getPool()).findById(organizationId, linkId);
  if (link === null) throw new NotFoundError("Assistant introuvable");
  if (channelsForLink(link).page.identificationMode !== "internal") {
    throw new ValidationError("Ce chatbot n’est pas configuré en accès interne");
  }
  return link;
}

/** GET /api/links/[id]/internal-access — membres et grants de l'assistant. */
export async function GET(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "links:update");
    if (actor.organizationId === null) throw new NotFoundError("Organisation introuvable");
    const { id } = await context.params;
    await internalLink(id, actor.organizationId);
    const pool = getPool();
    const [memberships, users, grants] = await Promise.all([
      pgMembershipRepository(pool).listForOrganization(actor.organizationId),
      pgUserRepository(pool).listAll(),
      pgInternalChatAccessRepository(pool).list(actor.organizationId, id),
    ]);
    const byId = new Map(users.map((user) => [user.id, user]));
    const members = memberships.flatMap((membership) => {
      const user = byId.get(membership.userId);
      if (user === undefined || !isRole(membership.role) || !can(membership.role, "chat:use")) {
        return [];
      }
      return [
        {
          userId: user.id,
          email: user.email,
          name: user.name ?? null,
          role: membership.role,
          roleLabel: ROLE_LABELS[membership.role],
          actif: user.actif,
        },
      ];
    });
    return NextResponse.json({
      members: members.sort((a, b) => (a.name ?? a.email).localeCompare(b.name ?? b.email, "fr")),
      grantedUserIds: grants.filter((grant) => grant.actif).map((grant) => grant.userId),
    });
  } catch (error) {
    return errorResponse(error);
  }
}

/** PUT /api/links/[id]/internal-access — remplace les utilisateurs autorisés. */
export async function PUT(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "links:update");
    if (actor.organizationId === null) throw new NotFoundError("Organisation introuvable");
    const { id } = await context.params;
    await internalLink(id, actor.organizationId);
    const body = await readJsonObject(request);
    const raw = body?.userIds;
    if (!Array.isArray(raw) || raw.some((value) => typeof value !== "string")) {
      throw new ValidationError("Liste d’utilisateurs invalide");
    }
    const userIds = [...new Set(raw as string[])];
    if (userIds.length > 200) throw new ValidationError("Trop d’utilisateurs sélectionnés");
    await pgInternalChatAccessRepository(getPool()).replace(
      actor.organizationId,
      id,
      userIds,
      actor.id,
    );
    return NextResponse.json({ ok: true, userIds });
  } catch (error) {
    return errorResponse(error);
  }
}
