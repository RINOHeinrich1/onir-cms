import { describeAiOperation } from "@/domain/ai-operations";
import type { OrganizationAiUsageOverview } from "@/domain/entities/organization-ai-quota";

/** Protection tableur : une opération inconnue est une donnée, jamais une formule. */
function csvText(value: string): string {
  const safe = /^[\s\uFEFF]*[=+\-@]/u.test(value) || /^[\t\r\n]/u.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

/** Export agrégé, même population réconciliée que le dashboard, sans données personnelles. */
export function exportDashboardAiUsage(usage: OrganizationAiUsageOverview): string {
  const header =
    "operation;label;category;phase;usage_records;prompt_tokens;completion_tokens;total_tokens";
  const rows = usage.operations.map((row) => {
    const definition = describeAiOperation(row.operation);
    return [
      csvText(row.operation),
      csvText(definition.label),
      csvText(definition.category),
      csvText(definition.phase),
      row.usageRecords,
      row.promptTokens,
      row.completionTokens,
      row.totalTokens,
    ].join(";");
  });
  return `\uFEFF${[header, ...rows].join("\r\n")}\r\n`;
}
