export type VisualColumn = { key: string; type: string };

export function prepareBarSeries(
  spec: { x?: string; y?: string; series?: string | null },
  columns: readonly VisualColumn[],
  rows: readonly unknown[][],
) {
  const xi = columns.findIndex((c) => c.key === spec.x);
  const yi = columns.findIndex((c) => c.key === spec.y);
  const si = spec.series ? columns.findIndex((c) => c.key === spec.series) : -1;
  if (xi < 0 || yi < 0)
    return { labels: [] as string[], series: [] as { name: string; values: number[] }[] };
  const labels = [...new Set(rows.map((row) => String(row[xi] ?? "")))].slice(0, 30);
  const seriesNames =
    si >= 0 ? [...new Set(rows.map((row) => String(row[si] ?? "")))].slice(0, 8) : ["Valeur"];
  const map = new Map<string, number[]>();
  for (const name of seriesNames)
    map.set(
      name,
      labels.map(() => 0),
    );
  for (const row of rows) {
    const label = String(row[xi] ?? "");
    const li = labels.indexOf(label);
    if (li < 0) continue;
    const name = si >= 0 ? String(row[si] ?? "") : "Valeur";
    const arr = map.get(name);
    if (arr !== undefined) arr[li] = (arr[li] ?? 0) + Number(row[yi] ?? 0);
  }
  return { labels, series: seriesNames.map((name) => ({ name, values: map.get(name) ?? [] })) };
}

export function prepareHistogram(
  spec: { x?: string; binCount?: number },
  columns: readonly VisualColumn[],
  rows: readonly unknown[][],
) {
  const xi = columns.findIndex((c) => c.key === spec.x);
  if (xi < 0) return [] as { label: string; count: number }[];
  const values = rows.map((row) => Number(row[xi])).filter((value) => Number.isFinite(value));
  if (values.length === 0) return [];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const count = Math.max(2, Math.min(30, spec.binCount ?? 10));
  const width = max === min ? 1 : (max - min) / count;
  const bins = Array.from({ length: count }, (_, i) => ({
    from: min + i * width,
    to: min + (i + 1) * width,
    count: 0,
  }));
  for (const value of values) {
    const index = Math.min(count - 1, Math.max(0, Math.floor((value - min) / width)));
    bins[index]!.count++;
  }
  return bins.map((bin) => ({
    label: `${Math.round(bin.from * 100) / 100} – ${Math.round(bin.to * 100) / 100}`,
    count: bin.count,
  }));
}

export function preparePivot(
  spec: { pivot?: { rows: string[]; columns: string[]; value: string; aggregate: string } },
  columns: readonly VisualColumn[],
  rows: readonly unknown[][],
) {
  const config = spec.pivot;
  if (config === undefined)
    return { rowKeys: [] as string[], colKeys: [] as string[], values: [] as number[][] };
  const ri = columns.findIndex((c) => c.key === config.rows[0]);
  const ci = columns.findIndex((c) => c.key === config.columns[0]);
  const vi = columns.findIndex((c) => c.key === config.value);
  if (ri < 0 || ci < 0 || vi < 0)
    return { rowKeys: [] as string[], colKeys: [] as string[], values: [] as number[][] };
  const rowKeys = [...new Set(rows.map((r) => String(r[ri] ?? "")))].slice(0, 100);
  const colKeys = [...new Set(rows.map((r) => String(r[ci] ?? "")))].slice(0, 30);
  const values = rowKeys.map(() => colKeys.map(() => 0));
  for (const row of rows) {
    const r = rowKeys.indexOf(String(row[ri] ?? ""));
    const c = colKeys.indexOf(String(row[ci] ?? ""));
    if (r < 0 || c < 0) continue;
    values[r]![c] = (values[r]![c] ?? 0) + Number(row[vi] ?? 0);
  }
  return { rowKeys, colKeys, values };
}

export function prepareHeatmap(
  spec: { x?: string; y?: string; value?: string },
  columns: readonly VisualColumn[],
  rows: readonly unknown[][],
): { rows: string[]; cols: string[]; values: number[][] } {
  const xi = columns.findIndex((c) => c.key === spec.x);
  const yi = columns.findIndex((c) => c.key === spec.y);
  const vi = columns.findIndex((c) => c.key === spec.value);
  if (xi < 0 || yi < 0 || vi < 0) return { rows: [], cols: [], values: [] };
  const rowKeys = [...new Set(rows.map((r) => String(r[yi] ?? "")))].slice(0, 50);
  const colKeys = [...new Set(rows.map((r) => String(r[xi] ?? "")))].slice(0, 30);
  const values = rowKeys.map(() => colKeys.map(() => 0));
  for (const row of rows) {
    const r = rowKeys.indexOf(String(row[yi] ?? ""));
    const c = colKeys.indexOf(String(row[xi] ?? ""));
    if (r >= 0 && c >= 0) values[r]![c] = (values[r]![c] ?? 0) + Number(row[vi] ?? 0);
  }
  return { rows: rowKeys, cols: colKeys, values };
}

export function prepareTreemap(
  spec: { x?: string; value?: string },
  columns: readonly VisualColumn[],
  rows: readonly unknown[][],
): { label: string; value: number }[] {
  const xi = columns.findIndex((c) => c.key === spec.x);
  const vi = columns.findIndex((c) => c.key === spec.value);
  if (xi < 0 || vi < 0) return [];
  const map = new Map<string, number>();
  for (const row of rows) {
    const label = String(row[xi] ?? "");
    map.set(label, (map.get(label) ?? 0) + Math.max(0, Number(row[vi] ?? 0)));
  }
  return [...map.entries()]
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 20);
}
