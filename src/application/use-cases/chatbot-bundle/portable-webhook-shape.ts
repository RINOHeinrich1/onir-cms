import { ValidationError } from "@/application/errors";
import { parseWebhookConfig } from "@/application/use-cases/webhooks/parse-webhook-config";

type Obj = Record<string, unknown>;
export type PortableWebhook = Obj & {
  ref: string;
  ficheKey: string | null;
  auth: Obj;
  headers: Obj[];
  queryParams: Obj[];
};

/** Internal shape-only native parsing. Placeholders never leave this call's
 * consumers as endpoint input. Real values are resolved and validated in B04. */
export function inspectPortableWebhookShape(
  h: PortableWebhook,
  path: string,
  onSlot: (ref: string, path: string) => void,
) {
  return parsePortableWebhook(h, path, "bundle-validation-only", (ref, at) => {
    onSlot(ref, at);
    return at.endsWith("/urlRef") || at.endsWith("/tokenUrlRef")
      ? "https://example.invalid/"
      : "bundle-validation-placeholder";
  });
}

function parsePortableWebhook(
  h: PortableWebhook,
  path: string,
  chatLinkId: string,
  resolve: (ref: string, path: string) => string,
) {
  function nativeSecrets(obj: Obj, keys: readonly string[], base: string): Obj {
    const out = { ...obj };
    for (const key of keys) {
      const ref = obj[`${key}Ref`];
      if (typeof ref !== "string") continue;
      out[key] = resolve(ref, `${base}/${key}Ref`);
      delete out[`${key}Ref`];
    }
    return out;
  }
  const auth = nativeSecrets(
    h.auth,
    ["token", "username", "password", "key", "secret", "tokenUrl", "clientId", "clientSecret"],
    `${path}/auth`,
  );
  const entries = (items: Obj[], key: string) =>
    items.map((item, j) => {
      if (item.secret !== true) return item;
      if (typeof item.secretRef !== "string")
        throw new ValidationError("Référence secrète manquante");
      return {
        name: item.name,
        secret: true,
        value: resolve(item.secretRef, `${path}/${key}/${j}/secretRef`),
      };
    });
  return parseWebhookConfig({
    ...nativeSecrets(h, ["url", "bodyTemplate"], path),
    chatLinkId,
    enabled: false,
    auth,
    headers: entries(h.headers, "headers"),
    queryParams: entries(h.queryParams, "queryParams"),
  });
}

/** Resolve only slots already approved by the freshly recomputed internal plan.
 * No IO, no logging and no placeholder in the commit path. This is a primitive,
 * not permission to persist; B04.C must validate all actual collection snapshots. */
export function resolvePortableWebhookConfig(
  h: PortableWebhook,
  path: string,
  chatLinkId: string,
  slots: ReadonlyMap<string, string>,
  approvedUses: ReadonlyMap<string, string>,
) {
  try {
    const native = parsePortableWebhook(h, path, chatLinkId, (ref, at) => {
      const value = slots.get(ref);
      if (
        approvedUses.get(at) !== ref ||
        typeof value !== "string" ||
        value.trim() === "" ||
        value.length > 100_000
      )
        throw new ValidationError("Slot webhook non résolu");
      return value;
    });
    if (
      native.enabled ||
      native.allowPrivateNetwork ||
      native.allowInsecureHttp ||
      !native.tlsVerify ||
      native.followRedirects ||
      new URL(native.url).protocol !== "https:" ||
      (native.auth.type === "oauth2_client_credentials" &&
        new URL(native.auth.tokenUrl).protocol !== "https:")
    )
      throw new ValidationError("Politique réseau incompatible");
    return native;
  } catch (error) {
    if (error instanceof ValidationError || error instanceof TypeError)
      throw new ValidationError("Configuration webhook importée invalide ou non résolue");
    throw error;
  }
}
