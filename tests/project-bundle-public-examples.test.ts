import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/project-bundles/schema/route";
import { PROJECT_BUNDLE_SCHEMA_V1 } from "@/domain/project-bundle/schema-v1";
import { parseProjectBundle } from "@/infrastructure/project-bundle/parse-project-bundle";

describe("R4 — contrat public projet et exemples réels", () => {
  it("sert exactement le JSON Schema du projet portable", async () => {
    const response = GET();
    expect(response.headers.get("cache-control")).toContain("public");
    expect(await response.json()).toEqual(PROJECT_BUNDLE_SCHEMA_V1);
  });
  for (const name of [
    "project-bundle-website-catalogue-v1.json",
    "project-bundle-assistant-v1.json",
    "project-bundle-business-monitoring-v1.json",
  ]) {
    it(`valide ${name} avec le parseur réel et maintient la parité publique`, () => {
      const source = readFileSync(`docs/examples/${name}`, "utf8");
      expect(readFileSync(`public/project-bundles/${name}`, "utf8")).toBe(source);
      const result = parseProjectBundle(source);
      expect(result.ok, JSON.stringify(result.ok ? [] : result.issues)).toBe(true);
      if (result.ok) {
        expect(result.bundle.format).toBe("onir.project-bundle");
        expect(result.bundle.spec.specVersion).toBe(1);
        expect(result.bundle.spec.project.activationRequested).toBe(false);
      }
    });
  }
});
