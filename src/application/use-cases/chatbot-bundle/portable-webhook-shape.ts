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
  function nativeSecrets(obj: Obj, keys: readonly string[], base: string): Obj {
    const out = { ...obj };
    for (const key of keys) {
      const ref = obj[`${key}Ref`];
      if (typeof ref !== "string") continue;
      onSlot(ref, `${base}/${key}Ref`);
      out[key] =
        key === "url" || key === "tokenUrl"
          ? "https://example.invalid/"
          : "bundle-validation-placeholder";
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
      if (typeof item.secretRef === "string")
        onSlot(item.secretRef, `${path}/${key}/${j}/secretRef`);
      return { name: item.name, secret: true, value: "bundle-validation-placeholder" };
    });
  return parseWebhookConfig({
    ...nativeSecrets(h, ["url", "bodyTemplate"], path),
    chatLinkId: "bundle-validation-only",
    enabled: false,
    auth,
    headers: entries(h.headers, "headers"),
    queryParams: entries(h.queryParams, "queryParams"),
  });
}
