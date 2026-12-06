import type { LinkDataBindingRepository } from "@/application/ports/link-data-binding-repository";
import type { TemplateDataBindingRepository } from "@/application/ports/template-data-binding-repository";
import type { TemplateFicheBindingRepository } from "@/application/ports/template-fiche-data-repository";
import type {
  ResolvedTemplateDataBinding,
  TemplateFicheBinding,
  TemplateFicheBindingScope,
} from "@/domain/template-fiche-data";
import { TemplateFicheError } from "@/domain/template-fiche-mapping";
/** Les gardes du contexte (lien/surface/version) sont à appeler en B2 avant ce résolveur. */
export async function resolveTemplateFicheBinding(
  deps: {
    fiches: TemplateFicheBindingRepository;
    sql: Pick<TemplateDataBindingRepository, "findById" | "findDefault">;
    links: LinkDataBindingRepository;
  },
  scope: TemplateFicheBindingScope,
): Promise<ResolvedTemplateDataBinding> {
  function fromFiche(
    binding: TemplateFicheBinding,
    expected: TemplateFicheBindingScope,
  ): ResolvedTemplateDataBinding {
    if (
      binding.organizationId !== expected.organizationId ||
      binding.templateVersionId !== expected.templateVersionId ||
      binding.contractKey !== expected.contractKey ||
      binding.linkId !== expected.linkId ||
      binding.surface !== expected.surface
    )
      throw new TemplateFicheError("DATA_UNAUTHORIZED", "$", "Configuration hors périmètre");
    return binding.mode === "disabled"
      ? { provider: "disabled" }
      : { provider: "fiche_model", binding };
  }
  if (scope.linkId !== null) {
    const override = await deps.fiches.findPublished(scope);
    if (override) return fromFiche(override, scope);
    const selections = await deps.links.list(scope.linkId);
    const id = Object.hasOwn(selections, scope.contractKey)
      ? selections[scope.contractKey]
      : undefined;
    if (id) {
      const binding = await deps.sql.findById(scope.organizationId, id);
      if (
        !binding ||
        binding.organizationId !== scope.organizationId ||
        binding.templateVersionId !== scope.templateVersionId ||
        binding.contractKey !== scope.contractKey
      )
        throw new TemplateFicheError("DATA_UNAUTHORIZED", "$", "Surcharge SQL hors périmètre");
      return binding.enabled ? { provider: "sql", binding } : { provider: "disabled" };
    }
  }
  const defaults = { ...scope, linkId: null, surface: null } as const;
  const binding = await deps.fiches.findPublished(defaults);
  if (binding) return fromFiche(binding, defaults);
  const sql = await deps.sql.findDefault(defaults);
  if (!sql) return { provider: "unbound" };
  if (
    sql.organizationId !== scope.organizationId ||
    sql.templateVersionId !== scope.templateVersionId ||
    sql.contractKey !== scope.contractKey
  )
    throw new TemplateFicheError("DATA_UNAUTHORIZED", "$", "Défaut SQL hors périmètre");
  return sql.enabled ? { provider: "sql", binding: sql } : { provider: "disabled" };
}
