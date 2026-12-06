import { createHmac, timingSafeEqual } from "node:crypto";
import { sessionSecret } from "@/infrastructure/config/app-secrets";

export type TemplateResourceAccess = {
  organizationId: string;
  linkId: string;
  templateVersionId: string;
  contractKey: string;
  surface: "page" | "widget";
  modelId: string;
  ficheId: string;
  locator: string;
  digest: string;
  bindingId: string;
  bindingRevision: number;
};

function signature(access: TemplateResourceAccess, expires: number): string {
  return createHmac("sha256", sessionSecret())
    .update(
      JSON.stringify([
        "template-resource-v2",
        access.organizationId,
        access.linkId,
        access.templateVersionId,
        access.contractKey,
        access.surface,
        access.modelId,
        access.ficheId,
        access.locator,
        access.digest,
        access.bindingId,
        access.bindingRevision,
        expires,
      ]),
    )
    .digest("base64url");
}

export function signedTemplateResourceUrl(access: TemplateResourceAccess): string {
  const expires = Date.now() + 60 * 60 * 1000;
  const params = new URLSearchParams({
    organizationId: access.organizationId,
    linkId: access.linkId,
    templateVersionId: access.templateVersionId,
    contractKey: access.contractKey,
    surface: access.surface,
    modelId: access.modelId,
    ficheId: access.ficheId,
    locator: access.locator,
    digest: access.digest,
    bindingId: access.bindingId,
    bindingRevision: String(access.bindingRevision),
    t: `${expires}.${signature(access, expires)}`,
  });
  return `/api/chat/template-resource?${params}`;
}

export function verifyTemplateResourceAccess(
  access: TemplateResourceAccess,
  token: string,
): boolean {
  const match = /^(\d+)\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match?.[1] || !match[2]) return false;
  const expires = Number(match[1]);
  if (!Number.isSafeInteger(expires) || expires <= Date.now()) return false;
  const provided = Buffer.from(match[2]);
  const expected = Buffer.from(signature(access, expires));
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}
