import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { ConflictError, NotFoundError, ValidationError } from "@/application/errors";
import { withFicheAccess } from "@/application/fiche-access-context";
import type { ChatLinkRepository } from "@/application/ports/chat-link-repository";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { TemplateFicheBindingRepository } from "@/application/ports/template-fiche-data-repository";
import type { VisualTemplateRepository } from "@/application/ports/visual-template-repository";
import { compileTemplateFicheConditions } from "@/domain/template-fiche-conditions";
import type { TemplateFicheBinding, TemplateFicheBindingScope } from "@/domain/template-fiche-data";
import { compileFicheMapping } from "@/domain/template-fiche-mapping";
import { appUrl } from "@/lib/env";
import { ficheDashboardResourceUrl } from "@/lib/fiche-image";
import { projectTemplateFicheData } from "./project-template-fiche-data";

export type TemplateFicheBindingDependencies = {
  fiches: TemplateFicheBindingRepository;
  models: FicheCollecteRepository;
  links: ChatLinkRepository;
  templates: VisualTemplateRepository;
};

function surfaceOf(value: unknown): "page" | "widget" | null {
  return value === "page" || value === "widget" ? value : null;
}

export async function listTemplateFicheBindings(
  deps: TemplateFicheBindingDependencies,
  actor: Actor,
  templateId: string,
  version: string,
  linkId: string | null,
  surface: unknown,
): Promise<{
  contracts: import("@/domain/data-contracts").TemplateDataContract[];
  models: unknown[];
  bindings: TemplateFicheBinding[];
  surface: "page" | "widget" | null;
}> {
  assertCan(actor, "visualtemplates:read");
  const organizationId = organizationOf(actor);
  const templateVersion = await deps.templates.findVersionForOrganization(
    organizationId,
    templateId,
    version,
  );
  if (templateVersion === null) throw new NotFoundError("Version de template introuvable");
  const models = await deps.models.list(organizationId);
  const bindings = await deps.fiches.listPublished(
    organizationId,
    templateVersion.id,
    linkId,
    surfaceOf(surface),
  );
  return {
    contracts: templateVersion.manifest.dataContracts ?? [],
    models,
    bindings,
    surface: surfaceOf(surface),
  };
}

export async function previewTemplateFicheBinding(
  deps: TemplateFicheBindingDependencies & {
    reader: import("@/application/ports/template-fiche-data-repository").TemplateFicheReader;
  },
  actor: Actor,
  templateId: string,
  input: unknown,
): Promise<{ data: unknown; truncated: boolean }> {
  assertCan(actor, "visualtemplates:create");
  const organizationId = organizationOf(actor);
  const body =
    input !== null && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const version = typeof body.version === "string" ? body.version : "";
  const contractKey = typeof body.contractKey === "string" ? body.contractKey : "";
  const linkId = typeof body.linkId === "string" && body.linkId.trim() !== "" ? body.linkId : null;
  const surface = surfaceOf(body.surface);
  const modelId = typeof body.modelId === "string" ? body.modelId : "";
  if (
    version === "" ||
    contractKey === "" ||
    modelId === "" ||
    linkId === null ||
    surface === null
  ) {
    throw new ValidationError("Aperçu incomplet");
  }
  const link = await deps.links.findById(organizationId, linkId);
  if (link === null) throw new NotFoundError("Chatbot introuvable");
  const templateVersion = await deps.templates.findVersionForOrganization(
    organizationId,
    templateId,
    version,
  );
  if (templateVersion === null) throw new NotFoundError("Version de template introuvable");
  const contract = templateVersion.manifest.dataContracts?.find(
    (entry) => entry.key === contractKey,
  );
  if (contract === undefined) throw new ValidationError("Contrat introuvable");
  if (contract.provider === "business_view")
    throw new ValidationError("Ce contrat exige une vue métier.");
  const models = await deps.models.list(organizationId);
  const root = models.find((model) => model.id === modelId);
  if (root === undefined) throw new ValidationError("Modèle introuvable");
  if (root.ownershipPolicy === "owner") assertCan(actor, "project:read");
  const maxRows = typeof body.maxRows === "number" ? body.maxRows : 100;
  const mapping = body.mapping;
  if (mapping === null || mapping === undefined) throw new ValidationError("Mapping requis");
  let conditions: import("@/domain/template-fiche-conditions").TemplateFicheCondition[];
  try {
    conditions = compileTemplateFicheConditions(root, body.conditions);
    compileFicheMapping({ contract, root, modelVersion: root.version, models, mapping, maxRows });
  } catch (error) {
    if (error instanceof Error) throw new ValidationError(error.message);
    throw error;
  }
  const result = await withFicheAccess({ kind: "backoffice", organizationId }, () =>
    projectTemplateFicheData(
      {
        models: deps.models,
        reader: deps.reader,
        resolveResource: async (resource) => {
          const url = ficheDashboardResourceUrl(resource.reference);
          if (url === null) throw new ValidationError("Ressource invalide");
          return new URL(url, appUrl()).toString();
        },
      },
      {
        organizationId,
        linkId,
        templateVersionId: templateVersion.id,
        surface,
        contract,
        binding: {
          organizationId,
          templateVersionId: templateVersion.id,
          contractKey,
          linkId,
          surface,
          id: "preview",
          revision: 0,
          mode: "fiche_model",
          modelId: root.id,
          modelVersion: root.version,
          mapping,
          conditions,
          maxRows,
        },
      },
    ),
  );
  return result;
}

export async function publishTemplateFicheBinding(
  deps: Omit<TemplateFicheBindingDependencies, "links"> & {
    links: Pick<ChatLinkRepository, "findById">;
  },
  actor: Actor,
  templateId: string,
  input: unknown,
): Promise<TemplateFicheBinding> {
  assertCan(actor, "visualtemplates:create");
  const organizationId = organizationOf(actor);
  const body =
    input !== null && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const version = typeof body.version === "string" ? body.version : "";
  const contractKey = typeof body.contractKey === "string" ? body.contractKey : "";
  const linkId = typeof body.linkId === "string" && body.linkId.trim() !== "" ? body.linkId : null;
  const surface = surfaceOf(body.surface);
  const mode =
    body.mode === "disabled" ? "disabled" : body.mode === "fiche_model" ? "fiche_model" : null;
  if (version === "" || contractKey === "" || mode === null) {
    throw new ValidationError("Version, contrat ou mode invalide");
  }
  if ((linkId === null) !== (surface === null)) {
    throw new ValidationError("Lien et surface doivent être fournis ensemble");
  }
  const expectedRevision =
    typeof body.expectedRevision === "number" &&
    Number.isInteger(body.expectedRevision) &&
    body.expectedRevision >= 0
      ? body.expectedRevision
      : 0;
  if (linkId !== null) {
    const link = await deps.links.findById(organizationId, linkId);
    if (link === null) throw new NotFoundError("Chatbot introuvable");
  }
  const templateVersion = await deps.templates.findVersionForOrganization(
    organizationId,
    templateId,
    version,
  );
  if (templateVersion === null) throw new NotFoundError("Version de template introuvable");
  const contract = templateVersion.manifest.dataContracts?.find(
    (entry) => entry.key === contractKey,
  );
  if (contract === undefined) throw new ValidationError("Contrat de données introuvable");
  if (contract.provider === "business_view")
    throw new ValidationError("Ce contrat exige une vue métier.");
  let scope: TemplateFicheBindingScope;
  if (linkId === null) {
    scope = {
      organizationId,
      templateVersionId: templateVersion.id,
      contractKey,
      linkId: null,
      surface: null,
    };
  } else {
    if (surface === null) throw new ValidationError("Surface invalide");
    scope = {
      organizationId,
      templateVersionId: templateVersion.id,
      contractKey,
      linkId,
      surface,
    };
  }
  if (mode === "disabled") {
    return saveBinding(deps.fiches, {
      scope,
      mode,
      modelId: null,
      modelVersion: null,
      mapping: null,
      maxRows: null,
      actorId: actor.id,
      expectedRevision,
    });
  }
  const modelId = typeof body.modelId === "string" ? body.modelId : "";
  const maxRows = typeof body.maxRows === "number" ? body.maxRows : 100;
  if (modelId === "") throw new ValidationError("Modèle de fiches requis");
  const models = await deps.models.list(organizationId);
  const root = models.find((model) => model.id === modelId);
  if (root === undefined) throw new ValidationError("Modèle de fiches introuvable");
  let conditions: import("@/domain/template-fiche-conditions").TemplateFicheCondition[];
  try {
    conditions = compileTemplateFicheConditions(root, body.conditions);
    compileFicheMapping({
      contract,
      root,
      modelVersion: root.version,
      models,
      mapping: body.mapping,
      maxRows,
    });
  } catch (error) {
    if (error instanceof Error) throw new ValidationError(error.message);
    throw error;
  }
  return saveBinding(deps.fiches, {
    scope,
    mode,
    modelId: root.id,
    modelVersion: root.version,
    mapping: body.mapping,
    conditions,
    maxRows,
    actorId: actor.id,
    expectedRevision,
  });
}

async function saveBinding(
  repository: TemplateFicheBindingRepository,
  input: Parameters<TemplateFicheBindingRepository["upsert"]>[0],
): Promise<TemplateFicheBinding> {
  try {
    return await repository.upsert(input);
  } catch (error) {
    if (error instanceof Error && error.message === "TEMPLATE_FICHE_REVISION_CONFLICT") {
      throw new ConflictError("Cette configuration a été modifiée entre-temps. Rechargez-la.");
    }
    throw error;
  }
}
