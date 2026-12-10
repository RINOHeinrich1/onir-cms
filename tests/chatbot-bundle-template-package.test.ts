import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validateTemplateManifest } from "@/domain/entities/visual-template";
import { writeBundleTemplateZip } from "@/infrastructure/archive/chatbot-bundle-zip";
import {
  packageManifestDigest,
  verifyIncomingTemplatePackage,
} from "@/infrastructure/chatbot-bundle/verify-template-package";

function fixture() {
  const raw = JSON.parse(readFileSync("template-kit/template/onirtech.template.json", "utf8"));
  // Real native starter manifest structure, synthetic executable bytes only.
  const entry = Buffer.from("export {};");
  const widget = Buffer.from("export const widget = true;");
  const sri = (data: Buffer) => `sha256-${createHash("sha256").update(data).digest("base64")}`;
  raw.ui.integrity = sri(entry);
  raw.ui.widget.integrity = sri(widget);
  delete raw.aiSkills;
  const native = validateTemplateManifest(raw);
  if (!native.ok) throw new Error("Fixture manifest invalid");
  const files = new Map([
    ["onirtech.template.json", Buffer.from(JSON.stringify(raw))],
    [native.value.ui.entry, entry],
    [native.value.ui.widget!.entry, widget],
  ]);
  const identity = {
    publisherId: native.value.publisher.id,
    key: native.value.id,
    version: native.value.version,
    manifestSha256: packageManifestDigest(native.value),
  };
  return { identity, files };
}
describe("B06.B package validation does not grant platform trust", () => {
  it("validates source digest and SRI, always prepares community iframe fallback", () => {
    const { identity, files } = fixture();
    const result = verifyIncomingTemplatePackage(writeBundleTemplateZip(files), identity);
    expect(result.sourceManifest.ui.mode).toBe("web-component");
    expect(result.iframeManifest.ui.mode).toBe("iframe");
    expect(result.iframeManifest.publisher.trustLevel).toBe("community");
    expect(() =>
      verifyIncomingTemplatePackage(writeBundleTemplateZip(files), { ...identity, key: "wrong" }),
    ).toThrow();
    expect(() =>
      verifyIncomingTemplatePackage(writeBundleTemplateZip(files), {
        ...identity,
        manifestSha256: "0".repeat(64),
      }),
    ).toThrow();
    files.set(result.sourceManifest.ui.entry, Buffer.from("tampered"));
    expect(() => verifyIncomingTemplatePackage(writeBundleTemplateZip(files), identity)).toThrow();
  });
});
