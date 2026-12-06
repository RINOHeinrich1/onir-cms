import { ficheResourceForField } from "@/domain/fiche-resource";
import { type FicheResourceProjection, TemplateFicheError } from "@/domain/template-fiche-mapping";
import { appUrl } from "@/lib/env";
import { sourceResourceDigest } from "@/lib/source-resource-digest";
import {
  signedTemplateResourceUrl,
  type TemplateResourceAccess,
} from "@/lib/template-resource-token";
import { projectTemplateFicheData } from "./project-template-fiche-data";

type ResourceScope = Omit<TemplateResourceAccess, "ficheId" | "locator" | "digest">;

export function projectTemplateResource(
  scope: ResourceScope,
  resource: Parameters<FicheResourceProjection>[0],
) {
  const info = ficheResourceForField(resource.reference, scope.organizationId, resource.field.type);
  if (info === null)
    throw new TemplateFicheError("DATA_CONTRACT_INVALID", "$", "Référence de ressource invalide");
  const locator = resource.path
    .map((part, index) =>
      typeof part === "number" ? `[${part}]` : `${index === 0 ? "" : "."}${part}`,
    )
    .join("");
  const access: TemplateResourceAccess = {
    ...scope,
    ficheId: resource.row.id,
    locator,
    digest: sourceResourceDigest(info.key),
  };
  return {
    access,
    key: info.key,
    url: new URL(signedTemplateResourceUrl(access), appUrl()).toString(),
  };
}

/** Revalide le mapping complet et les limites ; ne restitue jamais une référence hors JSON final. */
export async function resolveProjectedTemplateResource(
  deps: Omit<Parameters<typeof projectTemplateFicheData>[0], "resolveResource">,
  input: Parameters<typeof projectTemplateFicheData>[1],
  access: TemplateResourceAccess,
): Promise<string | null> {
  if (
    access.organizationId !== input.organizationId ||
    access.linkId !== input.linkId ||
    access.templateVersionId !== input.templateVersionId ||
    access.surface !== input.surface ||
    access.contractKey !== input.contract.key ||
    access.modelId !== input.binding.modelId ||
    access.bindingId !== input.binding.id ||
    access.bindingRevision !== input.binding.revision
  )
    return null;
  const matched = new Map<string, string>();
  const projected = await projectTemplateFicheData(
    {
      ...deps,
      resolveResource: async (resource) => {
        const candidate = projectTemplateResource(access, resource);
        if (
          candidate.access.ficheId === access.ficheId &&
          candidate.access.locator === access.locator &&
          candidate.access.digest === access.digest
        )
          matched.set(candidate.url, candidate.key);
        return candidate.url;
      },
    },
    input,
  );
  // Certains champs optionnels peuvent être omis après leur résolution.
  function findResource(value: unknown): string | null {
    if (typeof value === "string") return matched.get(value) ?? null;
    if (value !== null && typeof value === "object") {
      for (const child of Object.values(value)) {
        const key = findResource(child);
        if (key !== null) return key;
      }
    }
    return null;
  }
  return matched.size === 0 ? null : findResource(projected.data);
}
