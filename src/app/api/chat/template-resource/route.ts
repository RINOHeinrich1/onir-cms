import { ficheResourceResponse } from "@/app/api/_lib/fiche-resource-response";
import { readFicheResource } from "@/application/use-cases/fiches/resources/read-fiche-resource";
import { ficheResourceForField } from "@/domain/fiche-resource";
import { resolveResourceLocation } from "@/domain/source-resource-locator";
import { TemplateFicheError } from "@/domain/template-fiche-mapping";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheResourceRepository } from "@/infrastructure/db/fiche-resource-repository";
import { getPool } from "@/infrastructure/db/pool";
import {
  pgTemplateFicheBindingRepository,
  pgTemplateFicheReader,
} from "@/infrastructure/db/template-fiche-data-repository";
import { mediaStorage } from "@/infrastructure/storage";
import { sourceResourceDigest } from "@/lib/source-resource-digest";
import {
  type TemplateResourceAccess,
  verifyTemplateResourceAccess,
} from "@/lib/template-resource-token";
import { errorResponse } from "../../_lib/errors";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function notFound(): Response {
  return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
}

/** Capacité signée pour une ressource exposée par un binding de template fiche. */
export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams;
    const access: TemplateResourceAccess = {
      organizationId: params.get("organizationId") ?? "",
      linkId: params.get("linkId") ?? "",
      templateVersionId: params.get("templateVersionId") ?? "",
      contractKey: params.get("contractKey") ?? "",
      surface: params.get("surface") === "widget" ? "widget" : "page",
      modelId: params.get("modelId") ?? "",
      ficheId: params.get("ficheId") ?? "",
      locator: params.get("locator") ?? "",
      digest: params.get("digest") ?? "",
      bindingRevision: Number(params.get("bindingRevision") ?? "0"),
    };
    if (
      ![
        access.organizationId,
        access.linkId,
        access.templateVersionId,
        access.modelId,
        access.ficheId,
      ].every((value) => UUID.test(value)) ||
      !/^[a-z][a-z0-9_]{1,40}$/.test(access.contractKey) ||
      !/^[0-9a-f]{64}$/.test(access.digest) ||
      !Number.isSafeInteger(access.bindingRevision) ||
      access.bindingRevision < 1 ||
      access.locator.length === 0 ||
      !verifyTemplateResourceAccess(access, params.get("t") ?? "")
    )
      return notFound();

    const pool = getPool();
    const link = await pgChatLinkRepository(pool).findById(access.organizationId, access.linkId);
    if (
      link === null ||
      !link.actif ||
      (link.expiresAt !== null && Date.parse(link.expiresAt) <= Date.now())
    )
      return notFound();
    const binding = await pgTemplateFicheBindingRepository(pool).findPublished({
      organizationId: access.organizationId,
      templateVersionId: access.templateVersionId,
      contractKey: access.contractKey,
      linkId: access.linkId,
      surface: access.surface,
    });
    if (
      binding === null ||
      binding.mode !== "fiche_model" ||
      binding.revision !== access.bindingRevision ||
      binding.modelId !== access.modelId
    )
      return notFound();
    const reader = pgTemplateFicheReader(pool);
    const rows = await reader.list({
      organizationId: access.organizationId,
      linkId: access.linkId,
      modelId: access.modelId,
      modelVersion: binding.modelVersion,
      limit: binding.maxRows + 1,
    });
    const row = rows.find((entry) => entry.id === access.ficheId);
    if (row === undefined) return notFound();
    const models = await pgFicheCollecteRepository(pool).list(access.organizationId);
    const model = models.find((entry) => entry.id === access.modelId);
    if (model === undefined) return notFound();
    const location = resolveResourceLocation(model, row.data, models, access.locator);
    if (location === null) return notFound();
    const resource = ficheResourceForField(
      location.raw,
      access.organizationId,
      location.field.type,
    );
    if (resource === null || sourceResourceDigest(resource.key) !== access.digest)
      return notFound();
    const file = await readFicheResource(
      {
        storage: mediaStorage(access.organizationId),
        registry: pgFicheResourceRepository(pool),
      },
      access.organizationId,
      resource.key,
    );
    if (file === null) return notFound();
    return ficheResourceResponse(file, request.headers.get("range"), true);
  } catch (error) {
    if (error instanceof TemplateFicheError) return notFound();
    return errorResponse(error);
  }
}
