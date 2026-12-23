import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { validateDataValue, validateTemplateDataBlock } from "@/domain/data-contracts";

describe("exemples business_view — schéma et fixture", () => {
  it("les deux exemples valident leur contrat et leurs cellules hétérogènes", () => {
    const root = mkdtempSync(join(tmpdir(), "onir-bv-example-"));
    execFileSync(process.execPath, ["template-kit/examples/business-view/build.mjs", root]);
    for (const mode of ["table", "graph"]) {
      const dir = join(root, `vue-ventes-${mode}`);
      const manifest = JSON.parse(readFileSync(join(dir, "onirtech.template.json"), "utf8"));
      const fixture = JSON.parse(readFileSync(join(dir, "harness-data.json"), "utf8"));
      const block = validateTemplateDataBlock(manifest.data);
      expect(block.ok).toBe(true);
      if (!block.ok) continue;
      expect(block.value[0]?.provider).toBe("business_view");
      expect(validateDataValue(block.value[0]!.schema, fixture.ventes)).toEqual([]);
      expect(fixture.ventes.rows.some((row: unknown[]) => typeof row[1] === "number")).toBe(true);
    }
  });
});
