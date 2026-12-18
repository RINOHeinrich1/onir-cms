export type VisualizationKind =
  | "table"
  | "metric"
  | "bar"
  | "line"
  | "pie"
  | "donut"
  | "scatter"
  | "histogram"
  | "gauge"
  | "area"
  | "stacked_area"
  | "heatmap"
  | "treemap"
  | "pivot"
  | "bullet";

export type VisualizationSpec = {
  version: 1 | 2;
  kind: VisualizationKind;
  title?: string;
  x?: string;
  y?: string;
  value?: string;
  sort?: "asc" | "desc";
  unit?: string;
  format?: "number" | "integer" | "percent" | "currency";
  source?: "ai" | "user" | "table";
  series?: string | null;
  stack?: "grouped" | "stacked";
  orientation?: "vertical" | "horizontal";
  binCount?: number;
  target?: number;
  sparkline?: string;
  pivot?: {
    rows: string[];
    columns: string[];
    value: string;
    aggregate: "sum" | "avg" | "count" | "min" | "max";
  };
};

export type VisualizationColumn = { key: string; type: string };

const KINDS: readonly VisualizationKind[] = [
  "table",
  "metric",
  "bar",
  "line",
  "pie",
  "donut",
  "scatter",
  "histogram",
  "gauge",
  "area",
  "stacked_area",
  "heatmap",
  "treemap",
  "pivot",
  "bullet",
];

function col(columns: readonly VisualizationColumn[], key: unknown): VisualizationColumn | null {
  return typeof key === "string" ? (columns.find((c) => c.key === key) ?? null) : null;
}

export function validateVisualizationSpec(
  raw: unknown,
  columns: readonly VisualizationColumn[],
  rowCount: number,
):
  | { ok: true; spec: VisualizationSpec }
  | { ok: false; fallback: VisualizationSpec; reason: string } {
  const fallback: VisualizationSpec = { version: 1, kind: "table", source: "table" };
  if (raw === null || typeof raw !== "object" || Array.isArray(raw))
    return { ok: false, fallback, reason: "spec invalide" };
  const value = raw as Record<string, unknown>;
  const kind = value.kind;
  if (typeof kind !== "string" || !KINDS.includes(kind as VisualizationKind))
    return { ok: false, fallback, reason: "type inconnu" };
  const typed = kind as VisualizationKind;
  if (typed === "table")
    return {
      ok: true,
      spec: {
        version: 1,
        kind: "table",
        source: (value.source as VisualizationSpec["source"]) ?? "ai",
      },
    };
  if (typed === "metric") {
    const v = col(columns, value.value);
    if (rowCount !== 1 || v === null || !["number", "integer", "number"].includes(v.type))
      return { ok: false, fallback, reason: "metric exige 1 ligne numérique" };
    return {
      ok: true,
      spec: {
        version: 1,
        kind: "metric",
        value: v.key,
        ...(typeof value.title === "string" ? { title: value.title } : {}),
        format: (value.format as VisualizationSpec["format"]) ?? "number",
        source: "ai",
      },
    };
  }
  if (typed === "bar") {
    const x = col(columns, value.x);
    const y = col(columns, value.y);
    if (x === null || y === null || !["number", "integer"].includes(y.type))
      return { ok: false, fallback, reason: "bar exige x catégoriel et y numérique" };
    const series = col(columns, value.series);
    if (value.series !== undefined && value.series !== null && series === null)
      return { ok: false, fallback, reason: "colonne de série inconnue" };
    return {
      ok: true,
      spec: {
        version: 2,
        kind: "bar",
        x: x.key,
        y: y.key,
        ...(series === null ? {} : { series: series.key }),
        stack: value.stack === "stacked" ? "stacked" : "grouped",
        orientation: value.orientation === "horizontal" ? "horizontal" : "vertical",
        sort: value.sort === "asc" ? "asc" : "desc",
        ...(typeof value.title === "string" ? { title: value.title } : {}),
        ...(typeof value.unit === "string" ? { unit: value.unit } : {}),
        source: "ai",
      },
    };
  }
  if (typed === "line") {
    const x = col(columns, value.x);
    const y = col(columns, value.y);
    if (
      x === null ||
      y === null ||
      !["date", "datetime"].includes(x.type) ||
      !["number", "integer"].includes(y.type) ||
      rowCount < 2
    )
      return { ok: false, fallback, reason: "line exige date/datetime + numérique et ≥ 2 points" };
    const series = col(columns, value.series);
    if (value.series !== undefined && value.series !== null && series === null)
      return { ok: false, fallback, reason: "colonne de série inconnue" };
    return {
      ok: true,
      spec: {
        version: 2,
        kind: "line",
        x: x.key,
        y: y.key,
        ...(series === null ? {} : { series: series.key }),
        ...(typeof value.title === "string" ? { title: value.title } : {}),
        ...(typeof value.unit === "string" ? { unit: value.unit } : {}),
        source: "ai",
      },
    };
  }
  if (typed === "pie" || typed === "donut") {
    const x = col(columns, value.x);
    const y = col(columns, value.y);
    if (x === null || y === null || !["number", "integer"].includes(y.type) || rowCount > 8)
      return {
        ok: false,
        fallback,
        reason: "camembert exige une catégorie, une mesure et ≤ 8 lignes",
      };
    return {
      ok: true,
      spec: {
        version: 1,
        kind: typed,
        x: x.key,
        y: y.key,
        ...(typeof value.title === "string" ? { title: value.title } : {}),
        source: "ai",
      },
    };
  }
  if (typed === "scatter") {
    const x = col(columns, value.x);
    const y = col(columns, value.y);
    if (
      x === null ||
      y === null ||
      !["number", "integer"].includes(x.type) ||
      !["number", "integer"].includes(y.type) ||
      rowCount < 2
    )
      return { ok: false, fallback, reason: "scatter exige deux colonnes numériques" };
    return {
      ok: true,
      spec: {
        version: 1,
        kind: "scatter",
        x: x.key,
        y: y.key,
        ...(typeof value.title === "string" ? { title: value.title } : {}),
        source: "ai",
      },
    };
  }
  if (typed === "histogram") {
    const x = col(columns, value.x ?? value.y);
    if (x === null || !["number", "integer"].includes(x.type) || rowCount < 2)
      return { ok: false, fallback, reason: "histogram exige une colonne numérique" };
    return {
      ok: true,
      spec: {
        version: 1,
        kind: "histogram",
        x: x.key,
        ...(typeof value.title === "string" ? { title: value.title } : {}),
        source: "ai",
      },
    };
  }
  if (typed === "area" || typed === "stacked_area") {
    const x = col(columns, value.x);
    const y = col(columns, value.y);
    const series = col(columns, value.series);
    if (
      x === null ||
      y === null ||
      !["date", "datetime"].includes(x.type) ||
      !["number", "integer"].includes(y.type) ||
      rowCount < 2
    )
      return { ok: false, fallback, reason: "area exige date/datetime + numérique et ≥ 2 points" };
    if (value.series !== undefined && value.series !== null && series === null)
      return { ok: false, fallback, reason: "colonne de série inconnue" };
    return {
      ok: true,
      spec: {
        version: 2,
        kind: typed,
        x: x.key,
        y: y.key,
        ...(series === null ? {} : { series: series.key }),
        ...(typeof value.title === "string" ? { title: value.title } : {}),
        ...(typeof value.unit === "string" ? { unit: value.unit } : {}),
        source: "ai",
      },
    };
  }
  if (typed === "heatmap") {
    const x = col(columns, value.x);
    const y = col(columns, value.y ?? value.series);
    const v = col(columns, value.value ?? value.y);
    if (
      x === null ||
      y === null ||
      v === null ||
      x.key === y.key ||
      !["number", "integer"].includes(v.type) ||
      rowCount < 2
    )
      return { ok: false, fallback, reason: "heatmap exige 2 dimensions et 1 mesure numérique" };
    return {
      ok: true,
      spec: {
        version: 2,
        kind: "heatmap",
        x: x.key,
        y: y.key,
        value: v.key,
        ...(typeof value.title === "string" ? { title: value.title } : {}),
        source: "ai",
      },
    };
  }
  if (typed === "treemap") {
    const x = col(columns, value.x);
    const v = col(columns, value.value ?? value.y);
    if (x === null || v === null || !["number", "integer"].includes(v.type))
      return { ok: false, fallback, reason: "treemap exige 1 dimension et 1 mesure numérique" };
    return {
      ok: true,
      spec: {
        version: 2,
        kind: "treemap",
        x: x.key,
        value: v.key,
        ...(typeof value.title === "string" ? { title: value.title } : {}),
        ...(typeof value.unit === "string" ? { unit: value.unit } : {}),
        source: "ai",
      },
    };
  }
  if (typed === "pivot") {
    const pivot = value.pivot;
    if (pivot === null || typeof pivot !== "object" || Array.isArray(pivot))
      return { ok: false, fallback, reason: "pivot exige une configuration rows/columns/value" };
    const p = pivot as Record<string, unknown>;
    const rowKeys = Array.isArray(p.rows)
      ? p.rows.filter((k): k is string => typeof k === "string" && col(columns, k) !== null)
      : [];
    const colKeys = Array.isArray(p.columns)
      ? p.columns.filter((k): k is string => typeof k === "string" && col(columns, k) !== null)
      : [];
    const val = col(columns, p.value);
    if (
      rowKeys.length === 0 ||
      colKeys.length === 0 ||
      val === null ||
      !["number", "integer"].includes(val.type)
    )
      return { ok: false, fallback, reason: "pivot exige dimensions valides et mesure numérique" };
    const aggregate = ["sum", "avg", "count", "min", "max"].includes(String(p.aggregate))
      ? (p.aggregate as "sum" | "avg" | "count" | "min" | "max")
      : "sum";
    return {
      ok: true,
      spec: {
        version: 2,
        kind: "pivot",
        pivot: { rows: rowKeys, columns: colKeys, value: val.key, aggregate },
        ...(typeof value.title === "string" ? { title: value.title } : {}),
        source: "ai",
      },
    };
  }
  if (typed === "bullet") {
    const v = col(columns, value.value ?? value.y);
    if (v === null || !["number", "integer"].includes(v.type) || rowCount !== 1)
      return { ok: false, fallback, reason: "bullet exige une valeur numérique unique" };
    return {
      ok: true,
      spec: {
        version: 2,
        kind: "bullet",
        value: v.key,
        ...(typeof value.target === "number" ? { target: value.target } : {}),
        ...(typeof value.title === "string" ? { title: value.title } : {}),
        source: "ai",
      },
    };
  }
  const v = col(columns, value.value);
  if (v === null || !["number", "integer"].includes(v.type) || rowCount !== 1)
    return { ok: false, fallback, reason: "gauge exige une valeur numérique unique" };
  return {
    ok: true,
    spec: {
      version: 1,
      kind: "gauge",
      value: v.key,
      ...(typeof value.title === "string" ? { title: value.title } : {}),
      source: "ai",
    },
  };
}

export function heuristicVisualization(
  columns: readonly VisualizationColumn[],
  rowCount: number,
): VisualizationSpec {
  const numeric = columns.filter((c) => ["number", "integer"].includes(c.type));
  const categorical = columns.filter((c) =>
    ["string", "select", "date", "datetime"].includes(c.type),
  );
  if (rowCount === 1 && numeric.length === 1)
    return {
      version: 1,
      kind: "metric",
      value: numeric[0]!.key,
      format: numeric[0]?.type === "integer" ? "integer" : "number",
      source: "ai",
    };
  if (categorical.length >= 1 && numeric.length === 1 && categorical[0] && numeric[0]) {
    if (["date", "datetime"].includes(categorical[0].type) && rowCount >= 2)
      return { version: 1, kind: "line", x: categorical[0].key, y: numeric[0].key, source: "ai" };
    if (rowCount <= 8)
      return {
        version: 1,
        kind: "bar",
        x: categorical[0].key,
        y: numeric[0].key,
        sort: "desc",
        source: "ai",
      };
    return {
      version: 1,
      kind: "bar",
      x: categorical[0].key,
      y: numeric[0].key,
      sort: "desc",
      source: "ai",
    };
  }
  return { version: 1, kind: "table", source: "table" };
}
