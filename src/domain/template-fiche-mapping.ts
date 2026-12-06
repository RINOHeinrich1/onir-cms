import {
  type JsonSchemaNode,
  type JsonSchemaValue,
  type TemplateDataContract,
  validateDataValue,
} from "@/domain/data-contracts";
import type { TemplateDefinition, TemplateField } from "@/domain/entities/chat-template";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import type { TemplateDataErrorCode } from "@/domain/template-data";
export const TEMPLATE_FICHE_LIMITS = {
  rows: 1000,
  mappingBytes: 65536,
  mappingNodes: 500,
  depth: 3,
  outputNodes: 20000,
  outputBytes: 1048576,
  eagerBytes: 65536,
  readBytes: 8 * 1048576,
} as const;
export class TemplateFicheError extends Error {
  constructor(
    readonly code: TemplateDataErrorCode,
    readonly path: string,
    message: string,
  ) {
    super(message);
    this.name = "TemplateFicheError";
  }
}
function invalid(path: string, message: string): never {
  throw new TemplateFicheError("DATA_CONTRACT_INVALID", path, message);
}
function limit(path: string): never {
  throw new TemplateFicheError("DATA_LIMIT", path, "Budget de projection dépassé");
}
function object(value: unknown, path: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    invalid(path, "Objet attendu");
  return value as Record<string, unknown>;
}
function safeKey(key: string): boolean {
  return (
    key.length > 0 && key.length <= 64 && !["__proto__", "constructor", "prototype"].includes(key)
  );
}
function own<T>(obj: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(obj, key) ? obj[key] : undefined;
}
function exact(obj: Record<string, unknown>, keys: string[], path: string): void {
  if (Object.keys(obj).some((key) => !keys.includes(key)))
    invalid(path, "Propriété de mapping inconnue");
}
function bytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}
function check(schema: JsonSchemaNode, value: unknown, path: string): void {
  const error = validateDataValue(schema, value, path)[0];
  if (error) invalid(error.path, error.message);
}
function scalar(value: unknown, path: string): JsonSchemaValue {
  if (
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  )
    return value;
  return invalid(path, "Constante scalaire attendue");
}
function field(
  model: FicheCollecte | TemplateDefinition,
  name: unknown,
  path: string,
): TemplateField {
  if (typeof name !== "string" || !safeKey(name)) invalid(path, "Champ source invalide");
  const matches = model.fields.filter((f) => f && typeof f === "object" && f.name === name);
  if (matches.length !== 1 || !matches[0]) invalid(path, "Champ source absent ou ambigu");
  return matches[0];
}
function resource(f: TemplateField): boolean {
  return f.type === "file" || f.type === "image";
}
function compatible(f: TemplateField, target: JsonSchemaNode): boolean {
  if (f.type === "number") return target.type === "number" || target.type === "integer";
  if (f.type === "multi") return target.type === "array" && target.items?.type === "string";
  if (resource(f)) {
    const multiple = f.type === "file" && (f.file?.maxFiles ?? 1) > 1;
    return multiple
      ? target.type === "array" && target.items?.type === "string" && target.items.format === "uri"
      : target.type === "string" && target.format === "uri";
  }
  return (
    ["text", "textarea", "select", "url", "email", "date"].includes(f.type) &&
    target.type === "string"
  );
}
export type FicheMappingNode =
  | {
      kind: "field";
      field: string;
    }
  | {
      kind: "meta";
      key: "id" | "index";
    }
  | {
      kind: "constant";
      value: JsonSchemaValue;
    }
  | {
      kind: "object" | "array";
      field: string;
      modelId: string;
      modelVersion: number;
      item: FicheMappingItem;
    };
export type FicheMappingItem = Record<string, FicheMappingNode>;
export type FicheMapping = {
  collection: string;
  constants?: Record<string, JsonSchemaValue>;
  item: FicheMappingItem;
};
type CompiledNode = {
  schema: JsonSchemaNode;
  node: FicheMappingNode;
  field?: TemplateField;
  child?: CompiledItem;
  model?: FicheCollecte;
};
type CompiledItem = Record<string, CompiledNode>;
export type CompiledFicheMapping = {
  collection: string;
  constants: Record<string, JsonSchemaValue>;
  item: CompiledItem;
  root: FicheCollecte;
  schema: JsonSchemaNode;
  maxRows: number;
  maxBytes: number;
};
/** Compile une configuration non fiable, à partir des modèles courants du tenant. */
export function compileFicheMapping(input: {
  contract: TemplateDataContract;
  root: FicheCollecte;
  modelVersion: number;
  models: readonly FicheCollecte[];
  mapping: unknown;
  maxRows: number;
}): CompiledFicheMapping {
  const { contract, root, models } = input;
  if (contract.inputs.length || contract.schema.type !== "object")
    invalid("$", "Contrat non supporté en phase 1");
  if (root.version !== input.modelVersion) invalid("$", "Révision du modèle à revalider");
  if (
    !Number.isInteger(input.maxRows) ||
    input.maxRows < 1 ||
    input.maxRows > TEMPLATE_FICHE_LIMITS.rows
  )
    invalid("$", "Limite racine invalide");
  // Configuration issue de JSONB ou d'un formulaire JSON, jamais d'un objet exécutable.
  try {
    if (bytes(input.mapping) > TEMPLATE_FICHE_LIMITS.mappingBytes) limit("$");
  } catch (error) {
    if (error instanceof TemplateFicheError) throw error;
    invalid("$", "Mapping non sérialisable");
  }
  const raw = object(input.mapping, "$");
  exact(raw, ["collection", "constants", "item"], "$");
  const collection = raw.collection;
  if (typeof collection !== "string" || !safeKey(collection))
    invalid("$", "Collection racine invalide");
  const list = own(contract.schema.properties ?? {}, collection);
  if (list?.type !== "array" || list.items?.type !== "object")
    invalid("$", "Collection d'objets attendue");
  const constants: Record<string, JsonSchemaValue> = Object.create(null);
  for (const [key, value] of Object.entries(object(raw.constants ?? {}, "$"))) {
    const target = own(contract.schema.properties ?? {}, key);
    if (!safeKey(key) || key === collection || !target) invalid("$", "Constante racine inconnue");
    const v = scalar(value, key);
    check(target, v, key);
    constants[key] = v;
  }
  for (const key of contract.schema.required ?? [])
    if (key !== collection && !Object.hasOwn(constants, key))
      invalid("$", "Propriété racine requise non mappée");
  let nodes = 0;
  function compile(
    rawItem: unknown,
    schema: JsonSchemaNode,
    model: FicheCollecte,
    path: string,
    ancestors: string[],
    arrayItem: boolean,
  ): CompiledItem {
    if (ancestors.length > TEMPLATE_FICHE_LIMITS.depth || schema.type !== "object")
      invalid(path, "Profondeur ou type de mapping invalide");
    const result: CompiledItem = Object.create(null);
    for (const [key, value] of Object.entries(object(rawItem, path))) {
      if (++nodes > TEMPLATE_FICHE_LIMITS.mappingNodes) limit(path);
      const p = `${path}.${key}`;
      const target = own(schema.properties ?? {}, key);
      if (!safeKey(key) || !target) invalid(path, "Cible inconnue ou interdite");
      const spec = object(value, p);
      if (spec.kind === "constant") {
        exact(spec, ["kind", "value"], p);
        const v = scalar(spec.value, p);
        check(target, v, p);
        result[key] = { schema: target, node: { kind: "constant", value: v } };
      } else if (spec.kind === "meta") {
        exact(spec, ["kind", "key"], p);
        if (spec.key === "id") {
          if (ancestors.length !== 0 || target.type !== "string")
            invalid(p, "Métadonnée interdite");
          result[key] = { schema: target, node: { kind: "meta", key: "id" } };
        } else if (spec.key === "index") {
          if (!arrayItem || (target.type !== "integer" && target.type !== "number"))
            invalid(p, "Index de projection interdit");
          result[key] = { schema: target, node: { kind: "meta", key: "index" } };
        } else invalid(p, "Métadonnée interdite");
      } else if (spec.kind === "field") {
        exact(spec, ["kind", "field"], p);
        const f = field(model, spec.field, p);
        if (!compatible(f, target)) invalid(p, "Types incompatibles");
        result[key] = { schema: target, node: { kind: "field", field: f.name }, field: f };
      } else if (spec.kind === "object" || spec.kind === "array") {
        exact(spec, ["kind", "field", "modelId", "modelVersion", "item"], p);
        const f = field(model, spec.field, p);
        const child = models.find(
          (m) => m.id === spec.modelId && m.organizationId === root.organizationId,
        );
        const childSchema = spec.kind === "object" ? target : target.items;
        if (
          !child ||
          child.key !== f.ficheKey ||
          child.version !== spec.modelVersion ||
          child.id === model.id ||
          ancestors.includes(child.id) ||
          !childSchema ||
          childSchema.type !== "object" ||
          (spec.kind === "object"
            ? f.type !== "fiche"
            : f.type !== "tableau_de_fiches" || target.type !== "array")
        )
          invalid(p, "Sous-fiche incompatible, cyclique ou à revalider");
        const compiled = compile(
          spec.item,
          childSchema,
          child,
          p,
          [...ancestors, model.id],
          spec.kind === "array",
        );
        result[key] = {
          schema: target,
          node: {
            kind: spec.kind,
            field: f.name,
            modelId: child.id,
            modelVersion: child.version,
            item: Object.fromEntries(Object.entries(compiled).map(([k, n]) => [k, n.node])),
          },
          field: f,
          model: child,
          child: compiled,
        };
      } else invalid(p, "Type de mapping non supporté");
    }
    for (const required of schema.required ?? [])
      if (!Object.hasOwn(result, required)) invalid(path, "Propriété requise non mappée");
    return result;
  }
  return {
    collection,
    constants,
    root,
    schema: contract.schema,
    item: compile(raw.item, list.items, root, `$.${collection}`, [], true),
    maxRows: Math.min(input.maxRows, list.maxItems ?? TEMPLATE_FICHE_LIMITS.rows),
    maxBytes:
      contract.loading === "eager"
        ? TEMPLATE_FICHE_LIMITS.eagerBytes
        : TEMPLATE_FICHE_LIMITS.outputBytes,
  };
}
export type TemplateFicheRow = {
  id: string;
  organizationId: string;
  modelId: string;
  definition: TemplateDefinition | null;
  data: Record<string, unknown>;
  createdAt: string;
};
export type FicheResourceProjection = (input: {
  row: TemplateFicheRow;
  field: TemplateField;
  path: readonly (string | number)[];
  reference: string;
}) => Promise<string>;
function assertSnapshot(
  model: FicheCollecte,
  snapshot: TemplateDefinition | null,
  path: string,
): asserts snapshot is TemplateDefinition {
  if (
    !snapshot ||
    !Array.isArray(snapshot.fields) ||
    snapshot.key !== model.key ||
    (snapshot.sourceFicheId !== undefined && snapshot.sourceFicheId !== model.id) ||
    (snapshot.sourceVersion !== undefined && snapshot.sourceVersion > model.version)
  )
    invalid(path, "Snapshot incompatible ou modèle recréé");
}
function sameField(current: TemplateField, snapshot: TemplateField): boolean {
  return (
    current.type === snapshot.type &&
    current.ficheKey === snapshot.ficheKey &&
    current.unit === snapshot.unit &&
    JSON.stringify(current.options ?? []) === JSON.stringify(snapshot.options ?? []) &&
    (current.file?.maxFiles ?? 1) === (snapshot.file?.maxFiles ?? 1) &&
    JSON.stringify(current.file?.accept ?? []) === JSON.stringify(snapshot.file?.accept ?? []) &&
    JSON.stringify(current.file?.customExtensions ?? []) ===
      JSON.stringify(snapshot.file?.customExtensions ?? []) &&
    current.file?.maxBytes === snapshot.file?.maxBytes
  );
}
function uri(value: string, path: string): void {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
      invalid(path, "URI de ressource invalide");
  } catch {
    invalid(path, "URI de ressource invalide");
  }
}
function isExternalHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
}
/** Aucun accès DB/IA ici ; le resolver binaire sera fourni par B2. */
export async function projectFicheMapping(
  compiled: CompiledFicheMapping,
  rows: readonly TemplateFicheRow[],
  resolveResource?: FicheResourceProjection,
): Promise<{
  data: Record<string, unknown>;
  truncated: boolean;
}> {
  if (rows.length > compiled.maxRows + 1) limit("$");
  let nodes = 0,
    size = 0;
  function consume(value: unknown, path: string): void {
    if (++nodes > TEMPLATE_FICHE_LIMITS.outputNodes) limit(path);
    size += typeof value === "string" ? bytes(value) : 16;
    if (size > compiled.maxBytes) limit(path);
  }
  async function project(
    item: CompiledItem,
    model: FicheCollecte,
    snapshot: TemplateDefinition | null,
    data: Record<string, unknown>,
    row: TemplateFicheRow,
    path: string,
    sourcePath: (string | number)[],
    itemIndex: number,
    requiredKeys: readonly string[],
  ): Promise<Record<string, unknown>> {
    assertSnapshot(model, snapshot, path);
    const output: Record<string, unknown> = Object.create(null);
    consume(null, path);
    for (const [key, entry] of Object.entries(item)) {
      const p = `${path}.${key}`;
      const required = requiredKeys.includes(key);
      const node = entry.node;
      let v: unknown;
      if (node.kind === "meta") v = node.key === "index" ? itemIndex : row.id;
      else if (node.kind === "constant") v = node.value;
      else {
        const f = entry.field;
        if (!f || !sameField(f, field(snapshot, f.name, p)))
          invalid(p, "Champ historique incompatible");
        const raw = own(data, f.name);
        if (raw === undefined) continue;
        if (raw === null) invalid(p, "Valeur nulle non supportée");
        const next = [...sourcePath, f.name];
        if (node.kind === "object" || node.kind === "array") {
          if (!entry.child || !entry.model) invalid(p, "Mapping enfant absent");
          const child = snapshot.subFiches?.filter((s) => s.key === f.ficheKey);
          if (child?.length !== 1 || !child[0]) invalid(p, "Snapshot enfant absent ou ambigu");
          if (node.kind === "object")
            v = await project(
              entry.child,
              entry.model,
              child[0],
              object(raw, p),
              row,
              p,
              next,
              itemIndex,
              entry.schema.required ?? [],
            );
          else {
            if (!Array.isArray(raw)) invalid(p, "Tableau enfant attendu");
            if (raw.length > (entry.schema.maxItems ?? TEMPLATE_FICHE_LIMITS.rows)) limit(p);
            const values: unknown[] = [];
            for (const [i, x] of raw.entries())
              values.push(
                await project(
                  entry.child,
                  entry.model,
                  child[0],
                  object(x, p),
                  row,
                  `${p}[${i}]`,
                  [...next, i],
                  i,
                  entry.schema.items?.required ?? [],
                ),
              );
            v = values;
          }
        } else if (resource(f)) {
          try {
            if (f.type === "image" && typeof raw === "string" && isExternalHttpUrl(raw)) {
              uri(raw, p);
              v = raw;
              consume(raw, p);
            } else {
              if (!resolveResource) invalid(p, "Résolveur de ressources indisponible");
              const refs = Array.isArray(raw) ? raw : [raw];
              if (
                refs.length > (f.file?.maxFiles ?? 1) ||
                (entry.schema.type !== "array" && refs.length !== 1)
              )
                invalid(p, "Cardinalité fichier incompatible");
              const urls: string[] = [];
              for (const [i, ref] of refs.entries()) {
                if (typeof ref !== "string" || !ref.trim() || ref.length > 4096)
                  invalid(p, "Référence invalide");
                const url = await resolveResource({
                  row,
                  field: f,
                  path: Array.isArray(raw) ? [...next, i] : next,
                  reference: ref,
                });
                uri(url, p);
                consume(url, p);
                urls.push(url);
              }
              v = entry.schema.type === "array" ? urls : urls[0];
            }
          } catch (error) {
            if (
              !required &&
              error instanceof TemplateFicheError &&
              error.code === "DATA_CONTRACT_INVALID"
            ) {
              continue;
            }
            throw error;
          }
        } else {
          v = raw;
          if (f.type === "multi") {
            if (
              !Array.isArray(v) ||
              v.length > (entry.schema.maxItems ?? TEMPLATE_FICHE_LIMITS.rows) ||
              v.some((x) => typeof x !== "string" || !(f.options ?? []).includes(x))
            )
              invalid(p, "Choix multiples invalides");
            for (const x of v) consume(x, p);
          }
          if (f.type === "select" && (typeof v !== "string" || !(f.options ?? []).includes(v)))
            invalid(p, "Choix invalide");
          if (f.type === "url" && typeof v === "string") uri(v, p);
          if (f.type === "email" || f.type === "date")
            check({ type: "string", format: f.type }, v, p);
        }
      }
      check(entry.schema, v, p);
      consume(v, p);
      output[key] = v;
    }
    return output;
  }
  const items: Record<string, unknown>[] = [];
  for (const row of rows.slice(0, compiled.maxRows)) {
    if (row.organizationId !== compiled.root.organizationId || row.modelId !== compiled.root.id)
      throw new TemplateFicheError("DATA_UNAUTHORIZED", "$", "Fiche hors périmètre");
    items.push(
      await project(
        compiled.item,
        compiled.root,
        row.definition,
        object(row.data, "$"),
        row,
        `$.${compiled.collection}[${items.length}]`,
        [],
        items.length,
        compiled.schema.properties?.[compiled.collection]?.items?.required ?? [],
      ),
    );
  }
  const data = { ...compiled.constants, [compiled.collection]: items };
  if (bytes(data) > compiled.maxBytes) limit("$");
  check(compiled.schema, data, "$");
  return { data, truncated: rows.length > compiled.maxRows };
}
