import { createHmac, timingSafeEqual } from "node:crypto";
import { sessionSecret } from "@/infrastructure/config/app-secrets";

export type SourceResourceAccess = {
  organizationId: string;
  linkId: string;
  sourceId: string;
  modelKey: string;
  fieldKey: string;
  digest: string;
  /** v2 : chemin original de la ressource, incluant les indices des collections. */
  locator?: string;
  /** Extension déclarée non attestée d’une ressource opaque, liée à la signature. */
  extension?: string;
};

function signature(access: SourceResourceAccess, expires: number): string {
  return createHmac("sha256", sessionSecret())
    .update(
      JSON.stringify([
        access.locator === undefined ? "conversation-source-v1" : "conversation-source-v2",
        access.organizationId,
        access.linkId,
        access.sourceId,
        access.modelKey,
        access.fieldKey,
        access.digest,
        ...(access.locator === undefined ? [] : [access.locator]),
        ...(access.extension === undefined ? [] : [access.extension]),
        expires,
      ]),
    )
    .digest("base64url");
}

export function signedSourceResourceUrl(access: SourceResourceAccess): string {
  const expires = Date.now() + 60 * 60 * 1000;
  const params = new URLSearchParams({ ...access, t: `${expires}.${signature(access, expires)}` });
  return `/api/chat/source-resource?${params}`;
}

export function verifySourceResourceAccess(access: SourceResourceAccess, token: string): boolean {
  const match = /^(\d+)\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match?.[1] || !match[2]) return false;
  const expires = Number(match[1]);
  if (!Number.isSafeInteger(expires) || expires <= Date.now()) return false;
  const provided = Buffer.from(match[2]);
  const expected = Buffer.from(signature(access, expires));
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}
