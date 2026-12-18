import type { FieldDefaultRepository } from "@/application/ports/field-default-repository";
import type { TemplateDefinition } from "@/domain/entities/chat-template";
import {
  type AppliedFieldDefault,
  isMissingFieldValue,
  localDefaultValue,
  shouldApplyDefault,
} from "@/domain/field-defaults";

export type ApplyFicheFieldDefaultsInput = {
  definition: TemplateDefinition;
  data: Record<string, unknown>;
  mode: "create" | "update";
  organizationId: string;
  ficheCollecteId: string;
  repository?: FieldDefaultRepository;
  now?: Date;
};

export type ApplyFicheFieldDefaultsResult = {
  data: Record<string, unknown>;
  applied: AppliedFieldDefault[];
};

export async function applyFicheFieldDefaults(
  input: ApplyFicheFieldDefaultsInput,
): Promise<ApplyFicheFieldDefaultsResult> {
  const next: Record<string, unknown> = { ...input.data };
  const applied: AppliedFieldDefault[] = [];
  const now = input.now ?? new Date();
  for (const field of input.definition.fields) {
    const policy = field.defaultPolicy;
    if (policy === undefined || !shouldApplyDefault(field, input.mode)) continue;
    const missing = isMissingFieldValue(next[field.name]);
    if (input.mode === "create" && !missing && field.autoUpdate !== true) continue;
    if (input.mode === "update" && field.autoUpdate !== true) continue;
    let value: unknown;
    if (policy.kind === "autoIncrement") {
      if (input.repository === undefined) {
        throw new Error("Repository des compteurs requis pour autoIncrement");
      }
      value = await input.repository.nextAutoIncrement(
        input.organizationId,
        input.ficheCollecteId,
        field.name,
      );
    } else {
      value = localDefaultValue(policy, now);
    }
    next[field.name] = value;
    applied.push({ field: field.name, policyKind: policy.kind, value });
  }
  return { data: next, applied };
}
