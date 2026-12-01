import type { TemplateParamValues } from "@/domain/template-params";

export type ValueChange = {
  path: string;
  before: unknown;
  after: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function same(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    return left.every((entry, index) => same(entry, right[index]));
  }
  if (isRecord(left) || isRecord(right)) {
    if (!isRecord(left) || !isRecord(right)) return false;
    const leftKeys = Object.keys(left).sort();
    const rightKeys = Object.keys(right).sort();
    if (leftKeys.length !== rightKeys.length) return false;
    return leftKeys.every((key, index) => key === rightKeys[index] && same(left[key], right[key]));
  }
  return false;
}

function collect(before: unknown, after: unknown, path: string, out: ValueChange[]): void {
  if (same(before, after)) return;
  if (Array.isArray(before) && Array.isArray(after)) {
    const length = Math.max(before.length, after.length);
    for (let index = 0; index < length; index += 1) {
      collect(before[index], after[index], `${path}[${index}]`, out);
    }
    return;
  }
  if (isRecord(before) && isRecord(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const key of keys) {
      collect(before[key], after[key], path === "" ? key : `${path}.${key}`, out);
    }
    return;
  }
  out.push({ path, before, after });
}

export function diffTemplateValues(
  before: TemplateParamValues,
  after: TemplateParamValues,
): ValueChange[] {
  const changes: ValueChange[] = [];
  collect(before, after, "", changes);
  return changes;
}

type Scope = {
  paths?: string[] | undefined;
  collections?: string[] | undefined;
};

function pathTouches(path: string, scope: string): boolean {
  return path === scope || path.startsWith(`${scope}.`) || path.startsWith(`${scope}[`);
}

export function changesTouchScope(
  changes: ValueChange[],
  scope: Scope | undefined,
): boolean | null {
  if (scope === undefined) return null;
  const paths = scope.paths ?? [];
  const collections = scope.collections ?? [];
  if (paths.length === 0 && collections.length === 0) return null;
  return changes.some((change) =>
    [...paths, ...collections].some((entry) => pathTouches(change.path, entry)),
  );
}
