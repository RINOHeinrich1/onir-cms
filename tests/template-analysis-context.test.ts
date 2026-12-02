import { describe, expect, it } from "vitest";
import type { LoadedTemplateSkill } from "@/application/ports/template-skill-loader";
import {
  analysisContextSummary,
  buildTemplateAnalysisContext,
  summarizeTemplateSkills,
} from "@/application/use-cases/visual-templates/template-analysis-context";
import { buildTemplateCapabilities } from "@/application/use-cases/visual-templates/template-capabilities";
import type { TemplateEditorManifest } from "@/domain/template-editor";
import type { TemplateParamSchema } from "@/domain/template-params";

const schema: TemplateParamSchema[] = [
  {
    key: "blocks",
    label: "Blocs",
    description: "Blocs de la page",
    type: "array",
    default: [],
    items: {
      type: "object",
      default: {},
      properties: [
        { key: "kind", label: "Type", description: "", type: "string", default: "hero" },
      ],
    },
  },
];

const editor: TemplateEditorManifest = {
  version: 1,
  regions: [{ id: "main", label: "Principal" }],
  bindings: [],
};

const skills: LoadedTemplateSkill[] = [
  {
    ref: {
      id: "puzzle-style-button",
      format: "onirtech.ai-skill.v1",
      path: "skills/puzzle-style-button.json",
      integrity: "sha256-AAAA",
    },
    skill: {
      schemaVersion: 1,
      format: "onirtech.ai-skill.v1",
      id: "puzzle-style-button",
      title: "Styles de bouton",
      description: "Modifier les styles d’un bouton.",
      version: "1.0.0",
      priority: 80,
      always: false,
      intents: [
        { id: "color", description: "Changer la couleur", keywords: ["couleur"], examples: [] },
      ],
      instructions: ["Cible un bouton existant."],
      context: { include: ["button"], maxCandidates: 20 },
      operations: { allowed: ["set"], constraints: ["Cible requise"] },
      examples: [{ request: "Mets le bouton en rouge" }],
    },
  },
];

describe("contexte d’analyse du template", () => {
  it("transmet le schéma, les capacités et les skills résumés", () => {
    const capabilities = buildTemplateCapabilities(editor, schema, { blocks: [] });
    const context = buildTemplateAnalysisContext({
      templateId: "puzzle",
      templateVersion: "1.1.0",
      schema,
      values: { blocks: [] },
      capabilities,
      skills,
    });
    expect(context.templateId).toBe("puzzle");
    expect(context.schema).toHaveLength(1);
    expect(context.capabilities.blockKinds).toEqual([]);
    expect(context.skills[0]?.title).toBe("Styles de bouton");
    expect(context.skills[0]?.operations.constraints).toContain("Cible requise");
  });

  it("résume les compteurs sans perdre le hash de contexte", () => {
    const capabilities = buildTemplateCapabilities(editor, schema, { blocks: [] }, "hash-1");
    const context = buildTemplateAnalysisContext({
      templateId: "puzzle",
      templateVersion: "1.1.0",
      schema,
      values: { blocks: [] },
      capabilities,
      skills,
    });
    expect(context.contextHash).toBe("hash-1");
    expect(analysisContextSummary(context)).toEqual({
      templateId: "puzzle",
      templateVersion: "1.1.0",
      contextHash: "hash-1",
      parameters: 1,
      collections: 0,
      insertions: 0,
      actions: 0,
      skills: 1,
    });
  });

  it("conserve les intents et exemples utiles au routage", () => {
    const summary = summarizeTemplateSkills(skills);
    expect(summary[0]?.intents[0]?.description).toBe("Changer la couleur");
    expect(summary[0]?.examples).toEqual(["Mets le bouton en rouge"]);
  });
});
