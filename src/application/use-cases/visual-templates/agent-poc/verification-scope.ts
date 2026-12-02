function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function changedTopLevelKeys(before: unknown, after: unknown): string[] {
  const left = record(before) ?? {};
  const right = record(after) ?? {};
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...keys].filter((key) => JSON.stringify(left[key]) !== JSON.stringify(right[key]));
}

function declaredScope(value: unknown): { collections: string[]; paths: string[] } {
  const scope = record(value);
  const collections = Array.isArray(scope?.collections)
    ? scope.collections.filter((entry): entry is string => typeof entry === "string")
    : [];
  const paths = Array.isArray(scope?.paths)
    ? scope.paths.filter((entry): entry is string => typeof entry === "string")
    : [];
  return { collections, paths };
}

export function scopeWasTouched(context: unknown): boolean | null {
  const input = record(context);
  if (input === null) return null;
  const scope = declaredScope(input.scope);
  if (scope.collections.length === 0 && scope.paths.length === 0) return null;
  const changed = changedTopLevelKeys(input.baseValues, input.candidateValues);
  if (changed.length === 0) return false;
  if (changed.some((key) => scope.collections.includes(key))) return true;
  return changed.some((key) =>
    scope.paths.some(
      (path) => path === key || path.startsWith(`${key}.`) || path.startsWith(`${key}[`),
    ),
  );
}
