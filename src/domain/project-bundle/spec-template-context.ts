import type { JsonSchemaNode, TemplateDataContract } from "@/domain/data-contracts";
import type { TemplateManifest } from "@/domain/entities/visual-template";
import type {
  TemplateParamNode,
  TemplateParamOption,
  TemplateParamSchema,
  TemplateParamValue,
} from "@/domain/template-params";

export type ProjectTemplateSchemaProjection = Readonly<{
  type: JsonSchemaNode["type"];
  required?: readonly string[];
  properties?: Readonly<Record<string, ProjectTemplateSchemaProjection>>;
  items?: ProjectTemplateSchemaProjection;
  enum?: readonly (string | number | boolean)[];
  const?: string | number | boolean;
  format?: string;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  additionalProperties?: boolean;
}>;

export type ProjectTemplateContractProjection = Readonly<{
  key: string;
  version: number;
  provider: "fiche_model" | "business_view";
  label: string;
  description: string;
  loading: string;
  inputs: readonly Readonly<{ key: string; type: string; required: boolean }>[];
  requiredFields: readonly string[];
  collections: readonly Readonly<{
    path: string;
    requiredFields: readonly string[];
    fields: Readonly<Record<string, string>>;
  }>[];
  schema: ProjectTemplateSchemaProjection;
}>;

export type ProjectTemplateParamProjection = Readonly<{
  key: string;
  label: string;
  description: string;
  type: string;
  default: TemplateParamValue;
  maxLength?: number;
  min?: number;
  max?: number;
  options?: readonly TemplateParamOption[];
  minItems?: number;
  maxItems?: number;
  properties?: readonly ProjectTemplateParamProjection[];
  items?: ProjectTemplateParamProjection;
}>;

export type ProjectTemplateContext = Readonly<{
  publisherId: string;
  key: string;
  version: string;
  capabilities: readonly string[];
  identificationModes: readonly string[];
  dataContracts: readonly ProjectTemplateContractProjection[];
  params: Readonly<{
    count: number;
    items: readonly ProjectTemplateParamProjection[];
  }>;
}>;

export type ProjectTemplateContextDiagnostic = Readonly<{
  code: string;
  path: string;
  message: string;
}>;

export const PROJECT_TEMPLATE_CONTEXT_MAX_BYTES = 48_000;

function projectSchema(node: JsonSchemaNode): ProjectTemplateSchemaProjection {
  const properties =
    node.properties === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(node.properties).map(([name, child]) => [name, projectSchema(child)]),
        );
  return {
    type: node.type,
    ...(node.required === undefined || node.required.length === 0
      ? {}
      : { required: [...node.required] }),
    ...(properties === undefined ? {} : { properties }),
    ...(node.items === undefined ? {} : { items: projectSchema(node.items) }),
    ...(node.enum === undefined ? {} : { enum: [...node.enum] }),
    ...(node.const === undefined ? {} : { const: node.const }),
    ...(node.format === undefined ? {} : { format: node.format }),
    ...(node.minLength === undefined ? {} : { minLength: node.minLength }),
    ...(node.maxLength === undefined ? {} : { maxLength: node.maxLength }),
    ...(node.minimum === undefined ? {} : { minimum: node.minimum }),
    ...(node.maximum === undefined ? {} : { maximum: node.maximum }),
    ...(node.minItems === undefined ? {} : { minItems: node.minItems }),
    ...(node.maxItems === undefined ? {} : { maxItems: node.maxItems }),
    ...(node.additionalProperties === true ? { additionalProperties: true } : {}),
  };
}

function collectCollections(
  node: ProjectTemplateSchemaProjection,
  path: string,
  output: {
    path: string;
    requiredFields: readonly string[];
    fields: Readonly<Record<string, string>>;
  }[],
): void {
  if (node.type === "array" && node.items?.type === "object" && node.items.properties) {
    output.push({
      path,
      requiredFields: [...(node.items.required ?? [])],
      fields: Object.fromEntries(
        Object.entries(node.items.properties).map(([name, child]) => [name, child.type]),
      ),
    });
  }
  if (node.properties !== undefined) {
    for (const [name, child] of Object.entries(node.properties))
      collectCollections(child, `${path}/${name}`, output);
  }
  if (node.items !== undefined) collectCollections(node.items, `${path}/[]`, output);
}

function projectContract(contract: TemplateDataContract): ProjectTemplateContractProjection {
  const schema = projectSchema(contract.schema);
  const collections: {
    path: string;
    requiredFields: readonly string[];
    fields: Readonly<Record<string, string>>;
  }[] = [];
  collectCollections(schema, "", collections);
  return {
    key: contract.key,
    version: contract.version,
    provider: contract.provider ?? "fiche_model",
    label: contract.label,
    description: contract.description,
    loading: contract.loading,
    inputs: contract.inputs.map((input) => ({
      key: input.key,
      type: input.type,
      required: input.required,
    })),
    requiredFields: [...(contract.schema.required ?? [])],
    collections,
    schema,
  };
}

function projectParamNode(node: TemplateParamNode): ProjectTemplateParamProjection {
  return {
    key: "key" in node ? String(node.key) : "item",
    label: "label" in node ? String(node.label) : "",
    description: "description" in node ? String(node.description) : "",
    type: node.type,
    default: node.default,
    ...(node.maxLength === undefined ? {} : { maxLength: node.maxLength }),
    ...(node.min === undefined ? {} : { min: node.min }),
    ...(node.max === undefined ? {} : { max: node.max }),
    ...(node.options === undefined
      ? {}
      : { options: node.options.map((option) => ({ value: option.value, label: option.label })) }),
    ...(node.minItems === undefined ? {} : { minItems: node.minItems }),
    ...(node.maxItems === undefined ? {} : { maxItems: node.maxItems }),
    ...(node.properties === undefined
      ? {}
      : { properties: node.properties.map((property) => projectParam(property)) }),
    ...(node.items === undefined ? {} : { items: projectParamNode(node.items) }),
  };
}

function projectParam(param: TemplateParamSchema): ProjectTemplateParamProjection {
  const node = projectParamNode(param);
  return { ...node, key: param.key, label: param.label, description: param.description };
}

/**
 * Projette le contexte du manifeste sélectionné (version exacte) pour le LLM :
 * contrats/structure complète bornée nativement, paramètres récursifs avec
 * défauts serveur, aucune valeur de fiche ni référence locale privée.
 * Aucune troncature JSON : si la projection dépasse le budget, un diagnostic
 * explicite est renvoyé avant l'appel IA.
 */
export function buildProjectTemplateContext(
  manifest: TemplateManifest,
  options: Readonly<{ maxBytes?: number }> = {},
):
  | { ok: true; value: ProjectTemplateContext }
  | { ok: false; diagnostics: readonly ProjectTemplateContextDiagnostic[] } {
  const maxBytes = options.maxBytes ?? PROJECT_TEMPLATE_CONTEXT_MAX_BYTES;
  const context: ProjectTemplateContext = {
    publisherId: manifest.publisher.id,
    key: manifest.id,
    version: manifest.version,
    capabilities: [...manifest.capabilities],
    identificationModes: [...(manifest.identificationModes ?? [])],
    dataContracts: manifest.dataContracts.map((contract) => projectContract(contract)),
    params: {
      count: manifest.params.length,
      items: manifest.params.map((param) => projectParam(param)),
    },
  };
  const bytes = new TextEncoder().encode(JSON.stringify(context)).length;
  if (bytes > maxBytes)
    return {
      ok: false,
      diagnostics: [
        {
          code: "template_context_too_large",
          path: "/selectedTemplate",
          message: `Contexte du template trop volumineux (${bytes} octets > ${maxBytes}).`,
        },
      ],
    };
  return { ok: true, value: context };
}
