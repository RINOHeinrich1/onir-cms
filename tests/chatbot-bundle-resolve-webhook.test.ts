import { describe, expect, it } from "vitest";
import {
  inspectPortableWebhookShape,
  type PortableWebhook,
  resolvePortableWebhookConfig,
} from "@/application/use-cases/chatbot-bundle/portable-webhook-shape";

const root = "/webhooks/0";
const link = "77777777-7777-4777-8777-777777777777";
function hook(auth: Record<string, unknown> = { type: "none" }): PortableWebhook {
  return {
    ref: "hook-1",
    ficheKey: "contact",
    name: "Webhook de test",
    urlRef: "destination",
    enabledRequested: true,
    bodyMode: "json",
    bodyTemplate: "{}",
    headers: [{ name: "X-Test", secret: true, secretRef: "shared" }],
    queryParams: [{ name: "test", secret: true, secretRef: "shared" }],
    auth,
  };
}
function uses(h: PortableWebhook) {
  const map = new Map<string, string>();
  inspectPortableWebhookShape(h, root, (ref, path) => map.set(path, ref));
  return map;
}
function values(h: PortableWebhook) {
  const slots = new Map<string, string>();
  for (const ref of uses(h).values()) {
    slots.set(
      ref,
      ref === "destination" || ref === "oauth-url" ? "https://example.invalid/" : "test-value",
    );
  }
  return slots;
}

describe("B04.C — résolution native des slots webhook", () => {
  it.each([
    { type: "none" },
    { type: "bearer", tokenRef: "token" },
    { type: "basic", usernameRef: "user", passwordRef: "password" },
    { type: "api_key_header", headerName: "X-Api-Key", keyRef: "key" },
    { type: "api_key_query", paramName: "api_key", keyRef: "key" },
    { type: "hmac", secretRef: "secret" },
    {
      type: "oauth2_client_credentials",
      tokenUrlRef: "oauth-url",
      clientIdRef: "client-id",
      clientSecretRef: "client-secret",
      scope: "",
    },
  ])("résout $type sans modifier le manifeste", (auth) => {
    const h = hook(auth);
    const before = JSON.stringify(h);
    const config = resolvePortableWebhookConfig(h, root, link, values(h), uses(h));
    expect(config.auth.type).toBe(auth.type);
    expect(config.enabled).toBe(false);
    expect(config.chatLinkId).toBe(link);
    expect(config.headers[0]?.value).toBe("test-value");
    expect(config.queryParams[0]?.value).toBe("test-value");
    expect(JSON.stringify(config)).not.toContain("bundle-validation-placeholder");
    expect(JSON.stringify(h)).toBe(before);
  });

  it("refuse un slot absent ou utilisé hors du chemin approuvé", () => {
    const h = hook();
    const slots = values(h);
    slots.delete("shared");
    expect(() => resolvePortableWebhookConfig(h, root, link, slots, uses(h))).toThrow();
    const wrong = uses(h);
    wrong.delete(`${root}/headers/0/secretRef`);
    expect(() => resolvePortableWebhookConfig(h, root, link, values(h), wrong)).toThrow();
  });

  it("revalide l'URL effectivement fournie et filtre l'erreur", () => {
    const h = hook();
    for (const url of ["http://example.invalid/", "https://user:secret@example.invalid/"]) {
      const slots = values(h);
      slots.set("destination", url);
      expect(() => resolvePortableWebhookConfig(h, root, link, slots, uses(h))).toThrow(
        "Configuration webhook importée invalide ou non résolue",
      );
    }
  });

  it("refuse une URL OAuth2 HTTP après substitution", () => {
    const h = hook({
      type: "oauth2_client_credentials",
      tokenUrlRef: "oauth-url",
      clientIdRef: "client-id",
      clientSecretRef: "client-secret",
    });
    const slots = values(h);
    slots.set("oauth-url", "http://example.invalid/");
    expect(() => resolvePortableWebhookConfig(h, root, link, slots, uses(h))).toThrow();
  });
});
