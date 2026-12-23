import { ficheResourceResponse } from "@/app/api/_lib/fiche-resource-response";
import { withFicheAccess } from "@/application/fiche-access-context";
import { readFicheResource } from "@/application/use-cases/fiches/resources/read-fiche-resource";
import { loadTemplateSpec } from "@/application/use-cases/visual-templates/link-template";
import { resolveTemplateFicheBinding } from "@/application/use-cases/visual-templates/resolve-template-fiche-binding";
import { resolveProjectedTemplateResource } from "@/application/use-cases/visual-templates/template-fiche-resource";
import { channelsForLink } from "@/domain/entities/chat";
import { TemplateFicheError } from "@/domain/template-fiche-mapping";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheResourceRepository } from "@/infrastructure/db/fiche-resource-repository";
import { pgOrganizationRepository } from "@/infrastructure/db/organization-repository";
import { getPool } from "@/infrastructure/db/pool";
import {
  pgTemplateFicheBindingRepository,
  pgTemplateFicheReader,
} from "@/infrastructure/db/template-fiche-data-repository";
import { pgVisualTemplateRepository } from "@/infrastructure/db/visual-template-repository";
import { mediaStorage } from "@/infrastructure/storage";
import {
  type TemplateResourceAccess,
  verifyTemplateResourceAccess,
} from "@/lib/template-resource-token";
import { errorResponse } from "../../_lib/errors";
import { requireRegisteredLinkAccess } from "../../_lib/registered-link-access";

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
      bindingId: params.get("bindingId") ?? "",
      bindingRevision: Number(params.get("bindingRevision") ?? "0"),
    };
    if (
      ![
        access.organizationId,
        access.linkId,
        access.templateVersionId,
        access.modelId,
        access.ficheId,
        access.bindingId,
      ].every((value) => UUID.test(value)) ||
      !/^[a-z][a-z0-9_]{1,40}$/.test(access.contractKey) ||
      !/^[0-9a-f]{64}$/.test(access.digest) ||
      !Number.isSafeInteger(access.bindingRevision) ||
      access.bindingRevision < 1 ||
      access.locator.length === 0 ||
      access.locator.length > 2048 ||
      params.get("surface") !== access.surface ||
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
    const organization = await pgOrganizationRepository(pool).findById(access.organizationId);
    if (organization === null || organization.suspendedAt !== null) return notFound();
    const channel = channelsForLink(link)[access.surface];
    // Le parcours public ne doit jamais autoriser un assistant interne.
    if (!channel.enabled || channel.identificationMode === "internal") return notFound();
    const spec = await loadTemplateSpec(
      { visualTemplates: pgVisualTemplateRepository(pool) },
      link,
      access.surface,
      channel,
    );
    const contract = spec?.dataContracts.find((entry) => entry.key === access.contractKey);
    if (spec?.versionId !== access.templateVersionId || contract === undefined) return notFound();
    const resolved = await resolveTemplateFicheBinding(
      { fiches: pgTemplateFicheBindingRepository(pool) },
      {
        organizationId: access.organizationId,
        linkId: access.linkId,
        templateVersionId: access.templateVersionId,
        contractKey: access.contractKey,
        surface: access.surface,
      },
    );
    if (resolved.provider !== "fiche_model") return notFound();
    const binding = resolved.binding;
    if (
      binding.id !== access.bindingId ||
      binding.revision !== access.bindingRevision ||
      binding.modelId !== access.modelId
    )
      return notFound();
    const model = await pgFicheCollecteRepository(pool).findById(
      access.organizationId,
      access.modelId,
    );
    if (!model) return notFound();
    const registered =
      model.ownershipPolicy === "owner"
        ? await requireRegisteredLinkAccess(link, request, access.surface)
        : null;
    const key = await withFicheAccess(
      registered
        ? {
            kind: "registered",
            organizationId: link.organizationId,
            linkId: link.id,
            appUserId: registered.appUser.id,
          }
        : undefined,
      () =>
        resolveProjectedTemplateResource(
          { models: pgFicheCollecteRepository(pool), reader: pgTemplateFicheReader(pool) },
          {
            organizationId: access.organizationId,
            linkId: access.linkId,
            templateVersionId: access.templateVersionId,
            surface: access.surface,
            contract,
            binding,
          },
          access,
        ),
    );
    if (key === null) return notFound();
    const file = await readFicheResource(
      {
        storage: mediaStorage(access.organizationId),
        registry: pgFicheResourceRepository(pool),
      },
      access.organizationId,
      key,
    );
    if (file === null) return notFound();
    return ficheResourceResponse(file, request.headers.get("range"), true);
  } catch (error) {
    if (error instanceof TemplateFicheError) return notFound();
    return errorResponse(error);
  }
}
