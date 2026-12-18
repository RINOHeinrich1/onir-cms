import type { AiClient } from "@/application/ports/ai-client";
import {
  heuristicVisualization,
  type VisualizationColumn,
  type VisualizationSpec,
  validateVisualizationSpec,
} from "@/domain/business-views/visualization";

export async function chooseBusinessViewVisualization(
  ai: AiClient,
  question: string,
  columns: readonly VisualizationColumn[],
  rows: readonly unknown[][],
): Promise<VisualizationSpec> {
  const fallback = heuristicVisualization(columns, rows.length);
  try {
    const raw = await ai.complete({
      system: "Tu choisis une structure de visualisation. Réponds en JSON strict sans code.",
      messages: [
        {
          role: "user",
          content: JSON.stringify({
            question,
            columns,
            rowCount: rows.length,
            sampleRows: rows.slice(0, 5),
            allowed: [
              "table",
              "metric",
              "bar",
              "line",
              "pie",
              "donut",
              "scatter",
              "histogram",
              "gauge",
            ],
            output:
              '{"version":1,"kind":"bar|line|pie|donut|metric|table|scatter|histogram|gauge","x":"colonne","y":"colonne","value":"colonne","title":"..."}',
          }),
        },
      ],
      structured: true,
      reasoning: "disabled",
      maxTokens: 400,
      singleAttempt: true,
      usageOperation: "business_view_visualization",
    });
    const parsed: unknown = JSON.parse(raw);
    const checked = validateVisualizationSpec(parsed, columns, rows.length);
    return checked.ok ? checked.spec : fallback;
  } catch {
    return fallback;
  }
}
