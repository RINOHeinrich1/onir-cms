import {
  scopedSourceStorageKey,
  sourceResourceDigest,
} from "@/application/use-cases/chat/conversation-source-projection";
import { resolveFieldUsage } from "@/domain/entities/chatbot-information";
import { PHOTO_MIME_TYPES } from "@/domain/entities/media";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgChatbotConfigRepository } from "@/infrastructure/db/chatbot-config-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { pgOrganizationRepository } from "@/infrastructure/db/organization-repository";
import { getPool } from "@/infrastructure/db/pool";
import { mediaStorage } from "@/infrastructure/storage";
import {
  type SourceResourceAccess,
  verifySourceResourceAccess,
} from "@/lib/conversation-source-token";
import { errorResponse } from "../../_lib/errors";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () =>
  new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });

/** Capability signée pour un champ exact, avec revalidation de la portée courante. */
export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams;
    const access: SourceResourceAccess = {
      organizationId: params.get("organizationId") ?? "",
      linkId: params.get("linkId") ?? "",
      sourceId: params.get("sourceId") ?? "",
      modelKey: params.get("modelKey") ?? "",
      fieldKey: params.get("fieldKey") ?? "",
      digest: params.get("digest") ?? "",
    };
    if (
      ![access.organizationId, access.linkId, access.sourceId].every((value) => UUID.test(value)) ||
      !/^[0-9a-f]{64}$/.test(access.digest) ||
      access.modelKey.length > 120 ||
      access.fieldKey.length > 120 ||
      !verifySourceResourceAccess(access, params.get("t") ?? "")
    )
      return notFound();
    const pool = getPool();
    const [organization, link, config, model] = await Promise.all([
      pgOrganizationRepository(pool).findById(access.organizationId),
      pgChatLinkRepository(pool).findById(access.organizationId, access.linkId),
      pgChatbotConfigRepository(pool, { bypassCache: true }).currentForLink(
        access.organizationId,
        access.linkId,
      ),
      pgFicheCollecteRepository(pool).findByKey(access.organizationId, access.modelKey),
    ]);
    if (
      organization === null ||
      organization.suspendedAt !== null ||
      link === null ||
      !link.actif ||
      (link.expiresAt !== null && Date.parse(link.expiresAt) <= Date.now()) ||
      model === null
    )
      return notFound();
    if (link.currentConfigId != null && config?.id !== link.currentConfigId) return notFound();
    const selection = config?.informationSources?.dataSources?.models[access.modelKey];
    if (
      selection?.enabled !== true ||
      resolveFieldUsage(selection, access.fieldKey) !== "context_and_source"
    )
      return notFound();
    const field = model.fields.find((entry) => entry.name === access.fieldKey);
    if (field === undefined || (field.type !== "image" && field.type !== "file")) return notFound();
    const rows = await pgFicheRepository(pool).listForModelRuntime?.(
      access.organizationId,
      access.linkId,
      access.modelKey,
      [access.sourceId],
    );
    const fiche = rows?.find((entry) => entry.id === access.sourceId);
    if (
      fiche === undefined ||
      (selection.mode === "selected" &&
        !selection.ficheIds.some((id) => id === fiche.id || id === fiche.legacyId))
    )
      return notFound();
    const raw = fiche.data[field.name];
    const keys = (Array.isArray(raw) ? raw : [raw]).flatMap(
      (value) => scopedSourceStorageKey(value, access.organizationId) ?? [],
    );
    const key = keys.find((candidate) => sourceResourceDigest(candidate) === access.digest);
    if (key === undefined) return notFound();
    const file = await mediaStorage(access.organizationId).read(key);
    if (file === null || !(PHOTO_MIME_TYPES as readonly string[]).includes(file.contentType))
      return notFound();
    return new Response(new Uint8Array(file.data), {
      headers: {
        "Content-Type": file.contentType,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
