import type { LoadedTemplateSkill } from "@/application/ports/template-skill-loader";
import type { TemplateParamSchema, TemplateParamValues } from "@/domain/template-params";
import type { TemplateCapabilityMap } from "./template-capabilities";

export type TemplateSkillSummary = {
  id: string;
  version: string;
  title: string;
  description: string;
  priority: number;
  always: boolean;
  intents: Array<{ id: string; description: string; examples: string[] }>;
  instructions: string[];
  operations: { allowed: string[]; constraints: string[] };
  examples: string[];
};

export type TemplateAnalysisContext = {
  templateId: string;
  templateVersion: string;
  contextHash: string;
  schema: TemplateParamSchema[];
  values: TemplateParamValues;
  capabilities: TemplateCapabilityMap;
  skills: TemplateSkillSummary[];
};

export function summarizeTemplateSkills(skills: LoadedTemplateSkill[]): TemplateSkillSummary[] {
  return skills.map((loaded) => ({
    id: loaded.skill.id,
    version: loaded.skill.version,
    title: loaded.skill.title,
    description: loaded.skill.description,
    priority: loaded.skill.priority,
    always: loaded.skill.always,
    intents: loaded.skill.intents.map((intent) => ({
      id: intent.id,
      description: intent.description,
      examples: intent.examples,
    })),
    instructions: loaded.skill.instructions,
    operations: {
      allowed: loaded.skill.operations.allowed,
      constraints: loaded.skill.operations.constraints,
    },
    examples: loaded.skill.examples.map((example) => example.request),
  }));
}

export function buildTemplateAnalysisContext(input: {
  templateId: string;
  templateVersion: string;
  schema: TemplateParamSchema[];
  values: TemplateParamValues;
  capabilities: TemplateCapabilityMap;
  skills: LoadedTemplateSkill[];
}): TemplateAnalysisContext {
  return {
    templateId: input.templateId,
    templateVersion: input.templateVersion,
    contextHash: input.capabilities.sourceHash ?? `${input.templateId}@${input.templateVersion}`,
    schema: input.schema,
    values: input.values,
    capabilities: input.capabilities,
    skills: summarizeTemplateSkills(input.skills),
  };
}

export function analysisContextSummary(context: TemplateAnalysisContext) {
  return {
    templateId: context.templateId,
    templateVersion: context.templateVersion,
    contextHash: context.contextHash,
    parameters: context.schema.length,
    collections: context.capabilities.collections.length,
    insertions: context.capabilities.insertion.length,
    actions: context.capabilities.actionKinds.length,
    skills: context.skills.length,
  };
}
