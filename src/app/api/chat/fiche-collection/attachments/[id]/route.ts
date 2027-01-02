import { NextResponse } from "next/server";
import { NotFoundError } from "@/application/errors";
import { hashLinkToken } from "@/domain/link-token";
import { pgAttachmentRepository } from "@/infrastructure/db/attachment-repository";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { getPool } from "@/infrastructure/db/pool";
import { attachmentStorage } from "@/infrastructure/storage/attachments";
import { errorResponse } from "../../../../_lib/errors";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

/** DELETE /api/chat/fiche-collection/attachments/[id] — retire un upload staging. */
export async function DELETE(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const url = new URL(request.url);
    const token = url.searchParams.get("token")?.trim() ?? "";
    if (token === "") return NextResponse.json({ error: "Lien manquant" }, { status: 400 });
    const pool = getPool();
    const links = pgChatLinkRepository(pool);
    const link = await links.findByTokenHash(hashLinkToken(token));
    if (link === null || !link.actif) throw new NotFoundError("Lien introuvable");
    const { id } = await context.params;
    const attachments = pgAttachmentRepository(pool);
    const attachment = await attachments.findByIdPublic(id);
    if (
      attachment === null ||
      attachment.organizationId !== link.organizationId ||
      attachment.chatLinkId !== link.id
    ) {
      throw new NotFoundError("Pièce jointe introuvable");
    }
    await attachments.deletePending(link.organizationId, attachment.id);
    await attachmentStorage().remove(attachment.storageKey);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
