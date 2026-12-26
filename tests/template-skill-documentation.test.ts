import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import SkillDocsPage from "@/app/documentation/skill/page";
import TemplateMigrationPage from "@/app/documentation/template-migration/page";
import { declaredInputs } from "@/domain/business-views/runtime-context";
import { validateDataValue, validateTemplateDataBlock } from "@/domain/data-contracts";
import { parseTemplateAction } from "@/domain/template-contract";
import { collectElements, getAttribute, parseHtml, textOf } from "@/infrastructure/web/html-tree";
import type {
  ConversationSource,
  TemplateBusinessViewData,
} from "../packages/template-sdk/src/index";

const skill = readFileSync("skills/onirtech-template-sdk/SKILL.md", "utf8");
const migration = readFileSync("skills/onirtech-template-sdk/MIGRATION-PROMPT.md", "utf8");
function snippet(name: string, language: "json" | "ts"): string {
  const marker = `<!-- skill-example: ${name} -->\n\`\`\`${language}\n`;
  const parts = skill.split(marker);
  expect(parts).toHaveLength(2);
  const body = parts[1]?.split("\n```")[0];
  if (!body) throw new Error(`Exemple absent : ${name}`);
  return body;
}

// Validate the text an agent really copies; do not duplicate the examples here.
describe("documentation du Skill SDK — ADR-0193/0194/0196/0197", () => {
  it("valide le bloc de manifeste et la fixture hétérogène avec les validateurs du Host", () => {
    const manifest = JSON.parse(snippet("business-view-manifest", "json"));
    const fixture: { ventes: { default: TemplateBusinessViewData } } = JSON.parse(
      snippet("business-view-fixture", "json"),
    );
    expect(manifest.capabilities).toContain("data");
    const validation = validateTemplateDataBlock(manifest.data);
    expect(validation.ok).toBe(true);
    if (!validation.ok) throw new Error(JSON.stringify(validation.errors));
    const contract = validation.value[0];
    if (!contract) throw new Error("Contrat absent");
    expect(contract.provider).toBe("business_view");
    expect(contract.key).toBe("ventes");
    expect(contract.loading).toBe("lazy");
    const data = fixture.ventes.default;
    expect(validateDataValue(contract.schema, data)).toEqual([]);
    expect(data.rows).toEqual([
      ["A", 100],
      ["B", 200],
      ["C", 0],
    ]);
    expect(data.rows.every((row) => row.length === data.columns.length)).toBe(true);
    expect(data.rowCount).toBe(data.rows.length);
    expect(validateDataValue(contract.schema, { ...data, rowCount: "3" })).not.toEqual([]);
    for (const inputs of [{}, { categorie: "B" }, { categorie: null }, { categorie: "" }]) {
      expect(declaredInputs(contract.inputs, inputs)).toEqual(inputs);
      expect(
        parseTemplateAction({
          action: "loadData",
          payload: { requestId: "doc-1", contract: "ventes", inputs },
        }),
      ).toEqual({
        ok: true,
        value: { action: "loadData", payload: { requestId: "doc-1", contract: "ventes", inputs } },
      });
    }
    expect(declaredInputs(contract.inputs, { appUserId: "bob" })).toBeNull();
    expect(declaredInputs(contract.inputs, { categorie: ["B"] })).toBeNull();
  });

  it("la carte conversationnelle documentée est un objet source, pas le contrat direct", () => {
    const source: ConversationSource = JSON.parse(snippet("business-view-source", "json"));
    expect(source.modelKey).toBe("business_view");
    expect(source.fields.map(({ key, type }) => [key, type])).toEqual([
      ["date", "text"],
      ["count", "number"],
      ["rows", "text"],
    ]);
    expect(typeof source.fields[2]?.value).toBe("string");
    expect(JSON.parse(String(source.fields[2]?.value))).toEqual({
      columns: ["categorie", "total"],
      rows: [["B", 200]],
    });
    expect(source).not.toHaveProperty("rows");
  });

  it("compile les exemples TypeScript filtre et compte contre les exports publics du SDK du dépôt", () => {
    const dir = mkdtempSync(join(tmpdir(), "onir-skill-example-"));
    try {
      const files = ["business-view-filter", "account-controls"].map((name) => {
        const file = join(dir, `${name}.ts`);
        writeFileSync(file, snippet(name, "ts"));
        return file;
      });
      const program = ts.createProgram(files, {
        noEmit: true,
        strict: true,
        skipLibCheck: true,
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        types: [],
        paths: { "@onirtech/template-sdk": [resolve("packages/template-sdk/src/index.ts")] },
      });
      const diagnostics = ts.getPreEmitDiagnostics(program);
      expect(
        diagnostics.map((item) => ts.flattenDiagnosticMessageText(item.messageText, "\n")),
      ).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rend le Skill intégral, sans divergence entre la page et le fichier source", () => {
    const document = parseHtml(renderToStaticMarkup(createElement(SkillDocsPage)));
    const details = collectElements(document, (element) => element.tagName === "details");
    const codeBlocks = details.flatMap((element) =>
      collectElements(element, (pre) => pre.tagName === "pre").flatMap((pre) =>
        collectElements(pre, (code) => code.tagName === "code"),
      ),
    );
    expect(codeBlocks.map((block) => textOf(block)).join("")).toBe(skill);
    const copyButtons = details.flatMap((element) =>
      collectElements(
        element,
        (candidate) =>
          candidate.tagName === "button" &&
          getAttribute(candidate, "aria-label") === "Copier le code",
      ),
    );
    expect(copyButtons).toHaveLength(1);
  });

  it("rend le prompt de migration intégral et garde les réserves de qualification", () => {
    const document = parseHtml(renderToStaticMarkup(createElement(TemplateMigrationPage)));
    const pre = collectElements(document, (element) => element.tagName === "pre")[0];
    const code =
      pre === undefined
        ? undefined
        : collectElements(pre, (element) => element.tagName === "code")[0];
    expect(code === undefined ? "" : textOf(code)).toBe(migration);
    for (const marker of [
      "ADR-0193",
      "ADR-0194",
      "ADR-0196",
      "ADR-0197",
      "ONIR_FICHE_OWNERSHIP",
      "BFCache",
      "S3/DNS/préproduction",
    ]) {
      expect(skill).toContain(marker);
    }
    expect(migration).toContain("ADR-0196");
    expect(migration).toContain("ADR-0197");
  });
});
