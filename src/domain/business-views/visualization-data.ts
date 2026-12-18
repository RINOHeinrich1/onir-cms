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
