import { ValidationError } from "@/application/errors";
import { assertMappingsForDefinition } from "@/application/use-cases/webhooks/parse-webhook-config";
import type { TemplateDefinition } from "@/domain/entities/chat-template";
import { missingRequiredMappings } from "@/domain/webhook-trigger-contract";
import type { inspectPortableWebhookShape, PortableWebhook } from "./portable-webhook-shape";

type NativeShape = ReturnType<typeof inspectPortableWebhookShape>;

// No detection can prove that arbitrary text contains no secret. Review all
// nonempty literal HTTP values; clearly credential-like values require slots.
const sensitiveName =
  /authorization|cookie|token|secret|password|passwd|api[-_]?key|credential|signature/i;
export function sensitiveLiteral(h: PortableWebhook): boolean {
  const obviousCredential =
    /(?:\bBearer\s+[A-Za-z0-9._~+/-]{8,}|["'](?:password|client[_-]?secret|api[_-]?key|access[_-]?token)["']\s*:\s*["'][^"']+["'])/i;
  const values = [
    h.bodyTemplate,
    ...h.headers.map((entry) => entry.value),
    ...h.queryParams.map((entry) => entry.value),
  ];
  if (values.some((value) => typeof value === "string" && obviousCredential.test(value)))
    return true;
  return (
    [...h.headers, ...h.queryParams].some(
      (entry) =>
        entry.secret !== true &&
        typeof entry.name === "string" &&
        sensitiveName.test(entry.name) &&
        typeof entry.value === "string" &&
        entry.value !== "",
    ) ||
    [h.url, h.auth.tokenUrl].some((value) => {
      if (typeof value !== "string") return false;
      const url = new URL(value); // Native shape parser has already validated it.
      return [...url.searchParams.keys()].some((key) => sensitiveName.test(key));
    })
  );
}
export function hasLiteralHttpValues(h: PortableWebhook): boolean {
  return [
    h.url,
    h.bodyTemplate,
    h.auth.tokenUrl,
    h.auth.username,
    h.auth.clientId,
    h.auth.scope,
    ...h.headers.map((entry) => entry.value),
    ...h.queryParams.map((entry) => entry.value),
  ].some((value) => typeof value === "string" && value !== "");
}

/** Shape checks shared with both portable formats; never a network request. */
export function assertPortableWebhookMappings(
  native: NativeShape,
  definitions: readonly Omit<TemplateDefinition, "systemPrompt">[],
) {
  for (const snapshot of definitions) {
    const definition = { ...snapshot, systemPrompt: "" };
    assertMappingsForDefinition(native.fieldMappings, definition);
    for (const trigger of native.triggers) {
      const fields = [
        ...(trigger.fieldKey === null ? [] : [trigger.fieldKey]),
        ...(trigger.fieldKeys ?? []),
      ];
      if (fields.some((name) => !definition.fields.some((field) => field.name === name)))
        throw new ValidationError("Champ de déclencheur absent");
    }
    if (missingRequiredMappings(native.triggers, native.fieldMappings, definition).length > 0)
      throw new ValidationError("Mapping requis non garanti");
  }
}

export function portableWebhookNetworkAllowed(native: NativeShape): boolean {
  return !(
    native.allowPrivateNetwork ||
    native.allowInsecureHttp ||
    !native.tlsVerify ||
    native.followRedirects ||
    new URL(native.url).protocol !== "https:" ||
    (native.auth.type === "oauth2_client_credentials" &&
      new URL(native.auth.tokenUrl).protocol !== "https:")
  );
}
