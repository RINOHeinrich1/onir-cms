import { BadGatewayError } from "@/application/errors";
import {
  type ProjectReusedResourceProvenance,
  reuseModelFingerprint,
} from "@/domain/project-bundle/reuse-provenance";
import type {
  ProjectSpecDraftModel,
  ProjectSpecGenerationDraft,
} from "@/domain/project-bundle/spec-generation";
import type { ProjectAuthorizedInventory } from "./project-framing-inventory";

export type ResolvedProjectDraft = Readonly<{
  draft: ProjectSpecGenerationDraft;
  aliasToKey: ReadonlyMap<string, string>;
  reusedResources: readonly ProjectReusedResourceProvenance[];
}>;

/**
 * Résout côté serveur les références opaques de réutilisation choisies par le
 * LLM. Les définitions natives (champs, statuts, retrieval, ownership, portée)
 * viennent de l'inventaire autorisé, jamais du LLM ; aucune ressource native
 * n'est modifiée ni dupliquée.
 */
export function resolveProjectDraftResources(
  draft: ProjectSpecGenerationDraft,
  inventory: ProjectAuthorizedInventory,
): ResolvedProjectDraft {
  const aliasToKey = new Map<string, string>();
  const resolvedModels: ProjectSpecDraftModel[] = [...draft.models];
  const existingKeys = new Set(draft.models.map((model) => model.key));
  const reusedResources: ProjectReusedResourceProvenance[] = [];
  if (draft.reuse.length === 0) return { draft, aliasToKey, reusedResources };
  const resourceByRef = new Map<
    string,
    ProjectAuthorizedInventory["resources"]["models"][number]
  >();
  for (const resource of inventory.resources.models) {
    resourceByRef.set(resource.ref, resource);
    if (resource.knowledgeRef !== null) resourceByRef.set(resource.knowledgeRef, resource);
    if (resource.mediaRef !== null) resourceByRef.set(resource.mediaRef, resource);
  }
  const viewRefs = new Set(inventory.resources.views.map((resource) => resource.ref));
  for (const reuse of draft.reuse) {
    if (reuse.kind === "business_view") {
      if (!viewRefs.has(reuse.resourceRef))
        throw new BadGatewayError("Référence de vue existante inconnue.");
      // La réutilisation d'une vue native est exposée dans l'inventaire pour
      // arbitrage ; sa composition/matérialisation native reste une extension
      // contrôlée (voir matrice de couverture).
      throw new BadGatewayError("Réutilisation de vue native non supportée par D3.");
    }
    const resource = resourceByRef.get(reuse.resourceRef);
    if (!resource) throw new BadGatewayError("Référence de ressource existante inconnue.");
    const native = resource.model;
    if (existingKeys.has(native.key) || native.key !== reuse.key) {
      if (existingKeys.has(native.key))
        throw new BadGatewayError("Modèle existant dupliqué dans la composition.");
    }
    if (aliasToKey.has(reuse.key))
      throw new BadGatewayError("Alias de ressource réutilisée dupliqué.");
    if (existingKeys.has(native.key) && native.key !== reuse.key)
      throw new BadGatewayError("Collision de clé avec un modèle existant.");
    const reuseKey = reuse.key;
    aliasToKey.set(reuseKey, native.key);
    reusedResources.push({
      resourceRef: reuse.resourceRef,
      kind: reuse.kind === "knowledge" ? "knowledge" : reuse.kind === "media" ? "media" : "model",
      alias: reuseKey,
      portableRef: native.key,
      nativeId: native.id,
      nativeKey: native.key,
      version: native.version,
      fingerprint: reuseModelFingerprint(native),
      intention: "reuse",
    });
    // Une réutilisation peut utiliser un alias logique différent de la clé
    // native ; toutes les références du brouillon sont réécrites ci-dessous.
    const effectiveKey = native.key;
    if (existingKeys.has(effectiveKey))
      throw new BadGatewayError("Modèle réutilisé en collision avec un modèle créé.");
    existingKeys.add(effectiveKey);
    resolvedModels.push({
      key: effectiveKey,
      label: native.label,
      description: native.description,
      intent: native.intent,
      fields: [...native.fields],
      statuses: [...native.statuses],
      renderTemplate: native.renderTemplate,
      instructions: native.instructions,
      ownershipPolicy: native.ownershipPolicy ?? "shared",
      role: reuse.role ?? null,
      ...(native.retrieval === undefined ? {} : { retrieval: native.retrieval }),
      scopeMode: native.scopeMode ?? "global",
      defaultScopeMode: reuse.role === "profile" ? "none" : (native.defaultScopeMode ?? "global"),
      sourceVersion: native.version,
      reused: true,
    });
  }
  const mapKey = (key: string) => aliasToKey.get(key) ?? key;
  const mapModelId = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(mapModelId);
    if (value === null || typeof value !== "object") return value;
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (key === "modelId" && typeof child === "string" && child.startsWith("model:")) {
        const mapped = mapKey(child.slice("model:".length));
        out[key] = `model:${mapped}`;
      } else if (key === "ficheKey" && typeof child === "string") {
        out[key] = mapKey(child);
      } else if ((key === "modelRef" || key === "modelVersionRef") && typeof child === "string") {
        const base = child.endsWith("-v1") ? child.slice(0, -3) : child;
        const mapped = mapKey(base);
        out[key] =
          key === "modelVersionRef" ? `${mapped}${child.endsWith("-v1") ? "-v1" : ""}` : mapped;
      } else out[key] = mapModelId(child);
    }
    return out;
  };
  const resolved: ProjectSpecGenerationDraft = {
    ...draft,
    models: resolvedModels,
    project: draft.project.collectionModelKeys
      ? { ...draft.project, collectionModelKeys: draft.project.collectionModelKeys.map(mapKey) }
      : draft.project,
    sources: draft.sources.map((source) => ({
      ...source,
      modelKey: mapKey(source.modelKey),
    })),
    views: draft.views.map((view) => ({
      ...view,
      modelKey: mapKey(view.modelKey),
      plan: mapModelId(view.plan) as ProjectSpecGenerationDraft["views"][number]["plan"],
    })),
    ficheBindings: draft.ficheBindings.map((binding) => ({
      ...binding,
      modelKey: mapKey(binding.modelKey),
      mapping: mapModelId(binding.mapping) as Readonly<Record<string, unknown>>,
      ...(binding.conditions === undefined
        ? {}
        : {
            conditions: binding.conditions.map(
              (condition) => mapModelId(condition) as Readonly<Record<string, unknown>>,
            ),
          }),
    })),
  };
  return { draft: resolved, aliasToKey, reusedResources };
}
