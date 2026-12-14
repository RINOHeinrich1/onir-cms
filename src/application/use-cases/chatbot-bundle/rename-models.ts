import { ValidationError } from "@/application/errors";
import type { TemplateField } from "@/domain/entities/chat-template";
import type { BundleValidation } from "./validate-bundle";

type Definition = {
  key: string;
  fields: TemplateField[];
  subFiches?: Definition[];
  sourceModelRef?: string;
};
type Model = { ref: string; definition: Definition };
type Document = {
  dependencies: { models: Model[]; modelVersions: (Model & { modelRef: string })[] };
  chatbot: { config: { fiches: Definition[] } };
  records?: { modelRef: string; definitionSnapshot?: Definition }[];
};

/** Only after B01 validation. Work on a copy; refs, collection keys, text,
 * field names, values, webhook scopes and bindings are never string-replaced. */
export function renamePortableModels(
  parsed: Extract<BundleValidation, { ok: true }>,
  options: unknown,
  reuse: unknown,
): { document: unknown; renames: { ref: string; key: string }[] } {
  if (options === undefined) return { document: parsed.bundle, renames: [] };
  if (!Array.isArray(options) || options.length > 20)
    throw new ValidationError("Renommages invalides");
  const bundle = structuredClone(parsed.bundle) as Document;
  const keys = new Map<string, string>();
  const refs = new Set<string>();
  const renames: { ref: string; key: string }[] = [];
  for (const raw of options as unknown[]) {
    const option = raw as Record<string, unknown> | null;
    if (
      !option ||
      typeof option !== "object" ||
      Array.isArray(option) ||
      Object.keys(option).length !== 2 ||
      typeof option.ref !== "string" ||
      typeof option.key !== "string" ||
      option.key.length > 80 ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(option.key) ||
      refs.has(option.ref) ||
      (Array.isArray(reuse) && reuse.includes(option.ref))
    )
      throw new ValidationError("Renommage invalide ou contradictoire");
    const { ref, key } = option;
    const model = bundle.dependencies.models.find((m) => m.ref === ref);
    // No swaps or aliases: only a new, unique key, absent from the source catalog.
    if (
      !model ||
      bundle.dependencies.models.some((m) => m.definition.key === key) ||
      [...keys.values()].includes(key)
    )
      throw new ValidationError("Clé de renommage invalide ou dupliquée");
    keys.set(model.definition.key, key);
    refs.add(model.ref);
    renames.push({ ref: model.ref, key });
  }
  const sourceModels = new Map(
    (parsed.bundle as Document).dependencies.models.map((model) => [model.ref, model]),
  );
  const sourceByKey = new Map(
    [...sourceModels.values()].map((model) => [model.definition.key, model]),
  );

  // The root collection key is an independent identifier. A child snapshot key,
  // however, is the lookup key of a typed edge in its parent's fields. Rewrite
  // both ends of that edge together, including in otherwise unrenamed parents.
  function rewriteFields(definition: Definition): void {
    const renamedEdges = new Set<string>();
    for (const field of definition.fields) {
      if ((field.type === "fiche" || field.type === "tableau_de_fiches") && field.ficheKey) {
        const replacement = keys.get(field.ficheKey);
        if (replacement !== undefined) {
          renamedEdges.add(field.ficheKey);
          field.ficheKey = replacement;
        }
      }
    }
    for (const child of definition.subFiches ?? []) {
      if (renamedEdges.has(child.key)) {
        const source = sourceByKey.get(child.key);
        if (child.sourceModelRef !== undefined && child.sourceModelRef !== source?.ref)
          throw new ValidationError("Sous-snapshot ambigu");
        child.key = keys.get(child.key) ?? child.key;
      }
      rewriteFields(child);
    }
    const childKeys = (definition.subFiches ?? []).map((child) => child.key);
    if (new Set(childKeys).size !== childKeys.length)
      throw new ValidationError("Collision de sous-snapshots");
  }

  function rewriteOwned(definition: Definition): void {
    definition.key = keys.get(definition.key) ?? definition.key;
    rewriteFields(definition);
  }

  for (const model of bundle.dependencies.models) {
    if (keys.has(model.definition.key)) rewriteOwned(model.definition);
    else rewriteFields(model.definition);
  }
  for (const version of bundle.dependencies.modelVersions) {
    const source = sourceModels.get(version.modelRef);
    if (source !== undefined && keys.has(source.definition.key)) {
      // A version linked to the renamed model must still describe that model.
      // A divergent historical key is ambiguous: refuse rather than mutate it.
      if (version.definition.key !== source.definition.key)
        throw new ValidationError("Snapshot historique ambigu");
      rewriteOwned(version.definition);
    } else {
      if (keys.has(version.definition.key)) throw new ValidationError("Snapshot historique ambigu");
      rewriteFields(version.definition);
    }
  }
  for (const collection of bundle.chatbot.config.fiches) rewriteFields(collection);
  for (const record of bundle.records ?? []) {
    const snapshot = record.definitionSnapshot;
    if (snapshot === undefined) continue;
    const source = sourceModels.get(record.modelRef);
    if (source !== undefined && keys.has(source.definition.key)) {
      // The snapshot root identifies the collected model. If it diverges from
      // the linked model, modifying it would change an unrelated historical
      // definition: refuse it explicitly.
      if (snapshot.key !== source.definition.key)
        throw new ValidationError("Snapshot de fiche ambigu");
      rewriteOwned(snapshot);
    } else {
      if (keys.has(snapshot.key)) throw new ValidationError("Snapshot de fiche ambigu");
      rewriteFields(snapshot);
    }
  }

  return { document: bundle, renames };
}
