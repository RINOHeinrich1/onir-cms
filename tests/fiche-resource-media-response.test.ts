import { describe, expect, it } from "vitest";
import { ficheResourceResponse } from "@/app/api/_lib/fiche-resource-response";
import { resourceContentSecurityPolicy } from "@/app/api/_lib/resource-content-security";
import { FILE_MIMES, nativeMediaKind, OPAQUE_FILE_MIME } from "@/domain/file-formats";
import { ficheDashboardResourceMime } from "@/lib/fiche-image";

const restricted = "default-src 'none'; sandbox";
const data = Buffer.from("test bytes");

describe("transport HTTP des ressources natives et opaques", () => {
  it("autorise uniquement la directive native nécessaire pour chaque format du registre", () => {
    for (const mime of FILE_MIMES) {
      const kind = nativeMediaKind(mime);
      const response = ficheResourceResponse({ data, contentType: mime }, null);
      const policy = response.headers.get("content-security-policy");
      expect(policy).toBe(
        kind === "image"
          ? "default-src 'none'; img-src 'self'; sandbox"
          : kind === "audio" || kind === "video"
            ? "default-src 'none'; media-src 'self'; sandbox"
            : restricted,
      );
      expect(response.headers.get("content-type")).toBe(mime);
      expect(response.headers.get("content-disposition")?.startsWith("inline")).toBe(kind !== null);
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
      expect(resourceContentSecurityPolicy(mime, false)).toBe(restricted);
    }
  });

  it("n'élargit pas le CSP des fichiers opaques, SVG, HTML ou MIME non enregistrés", async () => {
    for (const mime of [OPAQUE_FILE_MIME, "image/svg+xml", "text/html", "video/unknown"]) {
      const response = ficheResourceResponse({ data, contentType: mime }, null, true);
      expect(response.headers.get("content-security-policy")).toBe(restricted);
      expect(response.headers.get("content-type")).toBe(OPAQUE_FILE_MIME);
      expect(response.headers.get("content-disposition")).toContain("attachment");
      expect(Buffer.from(await response.arrayBuffer())).toEqual(data);
    }
    const custom = ficheResourceResponse(
      { data, contentType: OPAQUE_FILE_MIME, customExtension: "glb" },
      null,
      true,
    );
    expect(custom.headers.get("content-disposition")).toBe('attachment; filename="document.glb"');
    expect(custom.headers.get("access-control-allow-origin")).toBe("*");
    expect(custom.headers.get("access-control-allow-credentials")).toBeNull();
  });

  it("identifie un média interne par sa clé, jamais par le suffixe d'une URL externe", () => {
    const key =
      "orgs/11111111-1111-1111-1111-111111111111/fiche-resources/22222222-2222-2222-2222-222222222222.mp4";
    expect(ficheDashboardResourceMime(key)).toBe("video/mp4");
    expect(ficheDashboardResourceMime(`/api/fiches/resource?key=${encodeURIComponent(key)}`)).toBe(
      "video/mp4",
    );
    expect(ficheDashboardResourceMime(key.replace(".mp4", ".opaque-glb"))).toBe(OPAQUE_FILE_MIME);
    expect(ficheDashboardResourceMime("https://example.test/video.mp4")).toBeNull();
    expect(ficheDashboardResourceMime("/video.mp4")).toBeNull();
    expect(ficheDashboardResourceMime("javascript:alert(1)")).toBeNull();
  });

  it("conserve la politique et les droits CORS sur les réponses Range", async () => {
    for (const signed of [false, true]) {
      const file = { data, contentType: "video/mp4" };
      const response = ficheResourceResponse(file, "bytes=0-3", signed);
      expect(response.status).toBe(206);
      expect(response.headers.get("content-range")).toBe(`bytes 0-3/${data.length}`);
      expect(response.headers.get("content-security-policy")).toBe(
        "default-src 'none'; media-src 'self'; sandbox",
      );
      expect(response.headers.get("access-control-allow-origin")).toBe(signed ? "*" : null);
      expect(await response.text()).toBe("test");
      const invalid = ficheResourceResponse(file, "bytes=999-", signed);
      expect(invalid.status).toBe(416);
      expect(invalid.headers.get("content-range")).toBe(`bytes */${data.length}`);
      expect(invalid.headers.get("content-security-policy")).toBe(
        response.headers.get("content-security-policy"),
      );
    }
  });
});
