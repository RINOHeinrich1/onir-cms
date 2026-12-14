import { ValidationError } from "@/application/errors";
import type {
  TemplateParamNode,
  TemplateParamSchema,
  TemplateParamValue,
  TemplateParamValues,
} from "@/domain/template-params";

export type PresentationAssetReader = {
  readVerified(
    organizationId: string,
    id: string,
  ): Promise<{
    id: string;
    organizationId: string;
    mime: string;
    sizeBytes: number;
    sha256: string;
  } | null>;
};
export type PortablePresentationAsset = {
  ref: string;
  kind: "template_param";
  fileName: string;
  mime: string;
  sizeBytes: number;
  sha256: string;
};
export function rejectKnownLocalResource(value: unknown): void {
  if (typeof value === "string") {
    if (
      /\/api\/(?:template-param-assets|template-assets|template-frame|fiches\/(?:photo|resource)|chat\/(?:source-resource|attachments))(?:\/|\?|$)/i.test(
        value,
      ) ||
      /[?&](?:x-amz-signature|x-goog-signature|awsaccesskeyid)=/i.test(value)
    )
      unavailable();
  } else if (Array.isArray(value)) {
    for (const item of value) rejectKnownLocalResource(item);
  } else if (value !== null && typeof value === "object") {
    for (const item of Object.values(value)) rejectKnownLocalResource(item);
  }
}
function unavailable(): never {
  throw new ValidationError("Ressource de présentation absente ou non portable");
}
const ASSET_URL =
  /^\/api\/template-param-assets\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

/** One registry per bundle, deduplication by local asset ID only, never across tenants.
 * Only persisted positions declared as image/url can be converted; ordinary text,
 * unknown parameters and theme strings cannot smuggle an internal resource. */
export function presentationAssetProjection(
  organizationId: string,
  reader?: PresentationAssetReader,
) {
  const assets = new Map<string, PortablePresentationAsset>();
  let total = 0;
  async function asset(id: string) {
    const existing = assets.get(id);
    if (existing !== undefined) return { $asset: existing.ref };
    if (reader === undefined)
      throw new ValidationError(
        "Asset de présentation requis : inclusion explicite et lecteur autorisé nécessaires",
      );
    if (assets.size >= 100) return unavailable();
    const row = await reader.readVerified(organizationId, id);
    if (
      row === null ||
      row.id !== id ||
      row.organizationId !== organizationId ||
      !Object.hasOwn(EXTENSIONS, row.mime) ||
      !Number.isSafeInteger(row.sizeBytes) ||
      row.sizeBytes < 1 ||
      row.sizeBytes > 2 * 1024 * 1024 ||
      !/^[a-f0-9]{64}$/.test(row.sha256)
    )
      return unavailable();
    total += row.sizeBytes;
    if (total > 32 * 1024 * 1024) return unavailable();
    const ref = `asset-param-${assets.size + 1}`;
    assets.set(id, {
      ref,
      kind: "template_param",
      fileName: `${ref}.${EXTENSIONS[row.mime]}`,
      mime: row.mime,
      sizeBytes: row.sizeBytes,
      sha256: row.sha256,
    });
    return { $asset: ref };
  }
  async function node(
    value: TemplateParamValue,
    schema: TemplateParamNode | undefined,
  ): Promise<TemplateParamValue> {
    if (typeof value === "string" && (schema?.type === "image" || schema?.type === "url")) {
      const id = ASSET_URL.exec(value)?.[1];
      if (id !== undefined) return asset(id);
    }
    if (Array.isArray(value) && schema?.type === "array" && schema.items !== undefined) {
      const items: TemplateParamValue[] = [];
      for (const item of value) items.push(await node(item, schema.items));
      return items;
    }
    if (
      typeof value === "object" &&
      value !== null &&
      !Array.isArray(value) &&
      schema?.type === "object"
    ) {
      if (Object.hasOwn(value, "$asset")) unavailable();
      const result: TemplateParamValues = Object.create(null);
      for (const [key, child] of Object.entries(value))
        result[key] = await node(
          child,
          schema.properties?.find((p) => p.key === key),
        );
      return result;
    }
    // Never permit a marker from the native persistence object itself.
    function check(value: TemplateParamValue) {
      if (value !== null && typeof value === "object") {
        if (Object.hasOwn(value, "$asset")) unavailable();
        for (const child of Object.values(value)) check(child);
      }
    }
    check(value);
    rejectKnownLocalResource(value);
    return value;
  }
  return {
    async params(values: TemplateParamValues, schema: TemplateParamSchema[] | undefined) {
      if (Object.hasOwn(values, "$asset")) unavailable();
      const result: TemplateParamValues = Object.create(null);
      for (const [key, value] of Object.entries(values))
        result[key] = await node(
          value,
          schema?.find((p) => p.key === key),
        );
      return result;
    },
    assets: () => [...assets.values()],
  };
}
