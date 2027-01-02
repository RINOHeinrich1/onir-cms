import { NextResponse } from "next/server";
import { toAttachmentDto } from "@/application/use-cases/attachments/manage-attachments";
import { storeLinkFicheAttachment } from "@/application/use-cases/fiches-collecte/store-link-fiche-attachment";
import { hashLinkToken } from "@/domain/link-token";
import { pgAttachmentRepository } from "@/infrastructure/db/attachment-repository";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgOrganizationRepository } from "@/infrastructure/db/organization-repository";
import { getPool } from "@/infrastructure/db/pool";
import { pgStorageQuotaRepository } from "@/infrastructure/db/storage-quota-repository";
import { attachmentStorage } from "@/infrastructure/storage/attachments";
import { errorResponse } from "../../../_lib/errors";

export const dynamic = "force-dynamic";

/** POST /api/chat/fiche-collection/attachments — upload staging sans conversation. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
    }
    const token = form.get("token");
    const fieldName = form.get("fieldName");
    const fichier = form.get("fichier");
    if (typeof token !== "string" || token.trim() === "") {
      return NextResponse.json({ error: "Lien manquant" }, { status: 400 });
    }
    if (typeof fieldName !== "string" || fieldName.trim() === "") {
      return NextResponse.json({ error: "Champ manquant" }, { status: 400 });
    }
    if (!(fichier instanceof File)) {
      return NextResponse.json({ error: "Fichier manquant" }, { status: 400 });
    }
    const pool = getPool();
    const link = await pgChatLinkRepository(pool).findByTokenHash(hashLinkToken(token.trim()));
    if (link === null || !link.actif) {
      return NextResponse.json({ error: "Lien introuvable" }, { status: 404 });
    }
    const organization = await pgOrganizationRepository(pool).findById(link.organizationId);
    if (organization === null || organization.suspendedAt !== null) {
      return NextResponse.json({ error: "Lien indisponible" }, { status: 404 });
    }
    const attachment = await storeLinkFicheAttachment(
      {
        attachments: pgAttachmentRepository(pool),
        storage: attachmentStorage(),
        storageQuota: pgStorageQuotaRepository(pool),
      },
      {
        link,
        fieldName: fieldName.trim(),
        fileName: fichier.name,
        data: Buffer.from(await fichier.arrayBuffer()),
      },
    );
    return NextResponse.json({ attachment: toAttachmentDto(attachment) }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
