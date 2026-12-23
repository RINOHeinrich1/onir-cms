import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { validateDataValue, validateTemplateDataBlock } from "@/domain/data-contracts";

describe("exemples business_view — schéma et fixture", () => {
  it("les variantes plateforme et organisation valident contrat et cellules", () => {
    for (const variant of [
      { args: [] as string[], suffix: "", mode: "web-component", trust: "verified" },
      { args: ["--organization"], suffix: "-org", mode: "iframe", trust: "community" },
    ]) {
      const root = mkdtempSync(join(tmpdir(), "onir-bv-example-"));
      execFileSync(process.execPath, [
        "template-kit/examples/business-view/build.mjs",
        root,
        ...variant.args,
      ]);
      for (const mode of ["table", "graph"]) {
        const dir = join(root, `vue-ventes-${mode}${variant.suffix}`);
        const manifest = JSON.parse(readFileSync(join(dir, "onirtech.template.json"), "utf8"));
        const fixture = JSON.parse(readFileSync(join(dir, "harness-data.json"), "utf8"));
        expect(manifest.ui.mode).toBe(variant.mode);
        expect(manifest.publisher.trustLevel).toBe(variant.trust);
        if (variant.suffix !== "") expect(manifest.id.endsWith(variant.suffix)).toBe(true);
        const block = validateTemplateDataBlock(manifest.data);
        expect(block.ok).toBe(true);
        if (!block.ok) continue;
        expect(block.value[0]?.provider).toBe("business_view");
        expect(validateDataValue(block.value[0]!.schema, fixture.ventes)).toEqual([]);
        expect(fixture.ventes.rows.some((row: unknown[]) => typeof row[1] === "number")).toBe(true);
      }
    }
  });
});
