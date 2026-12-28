import {
  type Actor,
  actorCan,
  assertCan,
  assertSuperAdmin,
  organizationOf,
} from "@/application/actor";
import { ConflictError, ValidationError } from "@/application/errors";
import type {
  ProjectTemplateCatalogReader,
  ProjectTemplateCatalogWriter,
} from "@/application/ports/project-template-catalog-repository";
import {
  type CatalogCriteria,
  parseCatalogPublication,
  projectTemplateCatalog,
} from "@/domain/project-template-catalog";

export async function listProjectTemplateCatalog(
  reader: ProjectTemplateCatalogReader,
  actor: Actor,
  criteria?: CatalogCriteria,
) {
  assertCan(actor, "visualtemplates:list");
  const organizationId = organizationOf(actor);
  const [imported, known] = await Promise.all([
    reader.listVisibleVersions(organizationId),
    reader.listKnownRevisions(),
  ]);
  return projectTemplateCatalog({
    organizationId,
    imported,
    known,
    canInstall: actorCan(actor, "visualtemplates:install"),
    canCreate: actorCan(actor, "links:create"),
    ...(criteria === undefined ? {} : { criteria }),
  });
}

export async function publishKnownTemplate(
  writer: ProjectTemplateCatalogWriter,
  actor: Actor,
  raw: unknown,
) {
  assertSuperAdmin(actor);
  const publication = parseCatalogPublication(raw);
  if (!publication) throw new ValidationError("Descripteur catalogue invalide");
  const revision = await writer.appendRevision(publication, actor.id);
  if (!revision) throw new ConflictError("Révision du catalogue modifiée");
  return revision;
}
