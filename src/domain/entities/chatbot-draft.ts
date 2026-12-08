/** Références de fiches temporaires : format courant et brouillons historiques. */
export function collectTemporaryFicheIds(state: unknown): string[] {
  if (state === null || typeof state !== "object" || Array.isArray(state)) return [];
  const dataDraft = (state as Record<string, unknown>).dataDraft;
  if (dataDraft === null || typeof dataDraft !== "object" || Array.isArray(dataDraft)) return [];
  const draft = dataDraft as Record<string, unknown>;
  const records = Array.isArray(draft.records) ? draft.records : [];
  const photos = Array.isArray(draft.records)
    ? []
    : Array.isArray(draft.photos)
      ? draft.photos
      : [];
  const ids = new Set<string>();
  for (const [items, field] of [
    [records, "ficheId"],
    [photos, "mediaId"],
  ] as const) {
    for (const item of items) {
      if (item === null || typeof item !== "object" || Array.isArray(item)) continue;
      const value = (item as Record<string, unknown>)[field];
      if (typeof value === "string" && value.trim()) ids.add(value.trim());
    }
  }
  return [...ids];
}
