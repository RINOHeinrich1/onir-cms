import { ficheResourceResponse } from "@/app/api/_lib/fiche-resource-response";
import { withFicheAccess } from "@/application/fiche-access-context";
import { readFicheResource } from "@/application/use-cases/fiches/resources/read-fiche-resource";
import { resolveSourcePathUsage } from "@/domain/conversation-source-fields";
import { ficheResourceForField } from "@/domain/fiche-resource";
import { isCustomFileExtension } from "@/domain/file-formats";
import { resolveResourceLocation, resourcePolicyPath } from "@/domain/source-resource-locator";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgChatbotConfigRepository } from "@/infrastructure/db/chatbot-config-repository";
import {
  pgFicheCollecteRepository,
  readFicheModelByKey,
} from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { pgFicheResourceRepository } from "@/infrastructure/db/fiche-resource-repository";
import { pgOrganizationRepository } from "@/infrastructure/db/organization-repository";
import { getPool } from "@/infrastructure/db/pool";
import { withTenantTransaction } from "@/infrastructure/db/tenant-transaction";
import { mediaStorage } from "@/infrastructure/storage";
import {
  type SourceResourceAccess,
  verifySourceResourceAccess,
} from "@/lib/conversation-source-token";
import { sourceResourceDigest } from "@/lib/source-resource-digest";
import { errorResponse } from "../../_lib/errors";
import { requireRegisteredLinkAccess } from "../../_lib/registered-link-access";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () =>
  new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });

/** Capability signée pour un champ exact, avec revalidation de la portée courante. */
export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams;
    const locator = params.get("locator");
    const extension = params.get("extension");
    const access: SourceResourceAccess = {
      organizationId: params.get("organizationId") ?? "",
      linkId: params.get("linkId") ?? "",
      sourceId: params.get("sourceId") ?? "",
      modelKey: params.get("modelKey") ?? "",
      fieldKey: params.get("fieldKey") ?? "",
      digest: params.get("digest") ?? "",
      ...(locator === null ? {} : { locator }),
      ...(extension === null ? {} : { extension }),
    };
    if (
      ![access.organizationId, access.linkId, access.sourceId].every((value) => UUID.test(value)) ||
      !/^[0-9a-f]{64}$/.test(access.digest) ||
      access.modelKey.length > 120 ||
      access.fieldKey.length > 120 ||
      (locator === null
        ? access.fieldKey.includes(".")
        : resourcePolicyPath(locator) !== access.fieldKey) ||
      (extension !== null && (locator === null || !isCustomFileExtension(extension))) ||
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
      withTenantTransaction(pool, access.organizationId, (client) =>
        readFicheModelByKey(client, access.organizationId, access.modelKey),
      ),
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
      resolveSourcePathUsage(selection, access.fieldKey) !== "context_and_source"
    )
      return notFound();
    const registered =
      model.ownershipPolicy === "owner"
        ? await requireRegisteredLinkAccess(link, request, link.surface)
        : null;
    const rows = await withFicheAccess(
      registered
        ? {
            kind: "registered",
            organizationId: link.organizationId,
            linkId: link.id,
            appUserId: registered.appUser.id,
          }
        : undefined,
      () =>
        pgFicheRepository(pool).listForModelRuntime?.(
          access.organizationId,
          access.linkId,
          access.modelKey,
          [access.sourceId],
        ),
    );
    const fiche = rows?.find((entry) => entry.id === access.sourceId);
    if (
      fiche === undefined ||
      (selection.mode === "selected" &&
        !selection.ficheIds.some((id) => id === fiche.id || id === fiche.legacyId))
    )
      return notFound();
    const models =
      locator !== null && access.fieldKey.includes(".")
        ? await pgFicheCollecteRepository(pool).list(access.organizationId)
        : [model];
    // Le v1 est strictement racine et limité aux anciennes images.
    const location =
      locator === null
        ? (() => {
            const field = model.fields.find((entry) => entry.name === access.fieldKey);
            return field !== undefined && Object.hasOwn(fiche.data, field.name)
              ? { field, raw: fiche.data[field.name] }
              : null;
          })()
        : resolveResourceLocation(model, fiche.data, models, locator);
    if (location === null) return notFound();
    const values = Array.isArray(location.raw) ? location.raw : [location.raw];
    const resource = values
      .flatMap(
        (value) => ficheResourceForField(value, access.organizationId, location.field.type) ?? [],
      )
      .find((candidate) => sourceResourceDigest(candidate.key) === access.digest);
    if (
      resource === undefined ||
      (locator === null && !resource.legacy) ||
      resource.customExtension !== (extension ?? undefined)
    )
      return notFound();
    const file = await readFicheResource(
      { storage: mediaStorage(access.organizationId), registry: pgFicheResourceRepository(pool) },
      access.organizationId,
      resource.key,
    );
    if (file === null) return notFound();
    return ficheResourceResponse(file, request.headers.get("range"), true);
  } catch (error) {
    return errorResponse(error);
  }
}
