import type { TemplateFicheBindingRepository } from "@/application/ports/template-fiche-data-repository";
import type {
  ResolvedTemplateDataBinding,
  TemplateFicheBindingScope,
} from "@/domain/template-fiche-data";
import { TemplateFicheError } from "@/domain/template-fiche-mapping";

/** Résout uniquement un binding de fiches publié ; aucun fallback SQL legacy. */
export async function resolveTemplateFicheBinding(
  deps: { fiches: Pick<TemplateFicheBindingRepository, "findPublished"> },
  scope: TemplateFicheBindingScope,
): Promise<ResolvedTemplateDataBinding> {
  function fromFiche(
    binding: NonNullable<Awaited<ReturnType<TemplateFicheBindingRepository["findPublished"]>>>,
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
  }
  const defaults = { ...scope, linkId: null, surface: null } as const;
  const binding = await deps.fiches.findPublished(defaults);
  return binding ? fromFiche(binding, defaults) : { provider: "unbound" };
}
