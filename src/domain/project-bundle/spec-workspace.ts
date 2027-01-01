import type { ProjectSpecDraftDiagnostic } from "@/domain/project-bundle/spec-generation";

export const PROJECT_SPEC_WORKSPACE_VERSION = 1;
export const PROJECT_SPEC_WORKSPACE_MAX_BYTES = 256_000;
export const PROJECT_SPEC_WORKSPACE_MAX_DEPTH = 12;

const TOP_LEVEL_KEYS = new Set([
  "metadata",
  "project",
  "models",
  "sources",
  "views",
  "ficheBindings",
  "reuse",
]);
const SECRET_PATTERNS = [
  /sk-[A-Za-z0-9_-]{16,}/,
  /Bearer\s+[A-Za-z0-9._-]{12,}/i,
  /-----BEGIN [A-Z ]+-----/,
];

export type ProjectSpecWorkspaceCause = Readonly<{
  code: string;
  path: string;
  ref?: string;
  kind?: "root" | "dependent";
  cause?: string;
}>;

export type ProjectSpecWorkspaceCandidate = Readonly<{
  value: Readonly<Record<string, unknown>>;
  fingerprint: string;
  causes: readonly ProjectSpecWorkspaceCause[];
  admissible: boolean;
  protectedDecisionsOk: boolean;
  stagesPassed: number;
  validComponents: readonly string[];
  bytes: number;
}>;

export type ProjectSpecWorkspaceState = Readonly<{
  version: typeof PROJECT_SPEC_WORKSPACE_VERSION;
  candidate: ProjectSpecWorkspaceCandidate | null;
  previousResult?: unknown;
  updatedAt: string;
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((entry) => stable(entry)).join(",")}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stable(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** Empreinte stable sans dépendre d'une bibliothèque externe. */
export function workspaceFingerprint(value: unknown): string {
  const text = stable(value);
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a:${(hash >>> 0).toString(16).padStart(8, "0")}:${text.length}`;
}

function validTree(value: unknown, depth: number): boolean {
  if (depth > PROJECT_SPEC_WORKSPACE_MAX_DEPTH) return false;
  if (value === null || typeof value === "boolean" || typeof value === "number")
    return typeof value !== "number" || Number.isFinite(value);
  if (typeof value === "string") {
    if (value.length > 4_000) return false;
    return !SECRET_PATTERNS.some((pattern) => pattern.test(value));
  }
  if (Array.isArray(value)) {
    if (value.length > 200) return false;
    return value.every((entry) => validTree(entry, depth + 1));
  }
  if (!isRecord(value)) return false;
  const entries = Object.entries(value);
  if (entries.length > 200) return false;
  return entries.every(([key, child]) => {
    if (key.length > 120 || key === "__proto__" || key === "constructor" || key === "prototype")
      return false;
    return validTree(child, depth + 1);
  });
}

function componentKeyFromCause(cause: ProjectSpecWorkspaceCause): string | null {
  const match = cause.path.match(/^\/(models|views|ficheBindings|sources)\/(\d+)/);
  if (!match) return null;
  return `${match[1]}:${match[2]}`;
}

export function candidateValidComponents(
  value: Readonly<Record<string, unknown>>,
  causes: readonly ProjectSpecWorkspaceCause[],
): string[] {
  const invalid = new Set<string>();
  for (const cause of causes) {
    const key = componentKeyFromCause(cause);
    if (key !== null) invalid.add(key);
  }
  const components: string[] = [];
  for (const section of ["models", "views", "ficheBindings", "sources"] as const) {
    const entries = value[section];
    if (!Array.isArray(entries)) continue;
    entries.forEach((_entry, index) => {
      const key = `${section}:${index}`;
      if (!invalid.has(key)) components.push(key);
    });
  }
  return components.sort();
}

/**
 * Construit un candidat d'espace de travail privé borné et typé. Refuse
 * explicitement un objet trop grand, trop profond, un texte libre brut de
 * réponse ou un secret manifeste. Ne tronque jamais.
 */
export function createWorkspaceCandidate(input: {
  draft: unknown;
  causes?: readonly (ProjectSpecDraftDiagnostic | ProjectSpecWorkspaceCause)[];
  stagesPassed?: number;
  protectedDecisionsOk?: boolean;
}): ProjectSpecWorkspaceCandidate | null {
  if (!isRecord(input.draft)) return null;
  if (Object.keys(input.draft).some((key) => !TOP_LEVEL_KEYS.has(key))) return null;
  if (!validTree(input.draft, 0)) return null;
  const bytes = new TextEncoder().encode(JSON.stringify(input.draft)).length;
  if (bytes > PROJECT_SPEC_WORKSPACE_MAX_BYTES) return null;
  const causes: ProjectSpecWorkspaceCause[] = (input.causes ?? []).map((entry) => ({
    code: entry.code,
    path: entry.path,
    ...(entry.ref === undefined ? {} : { ref: entry.ref }),
    ...(entry.kind === undefined ? {} : { kind: entry.kind }),
    ...(entry.cause === undefined ? {} : { cause: entry.cause }),
  }));
  return {
    value: input.draft,
    fingerprint: workspaceFingerprint(input.draft),
    causes,
    admissible: true,
    protectedDecisionsOk: input.protectedDecisionsOk !== false,
    stagesPassed: input.stagesPassed ?? 0,
    validComponents: candidateValidComponents(input.draft, causes),
    bytes,
  };
}

export function workspaceState(input?: {
  candidate?: ProjectSpecWorkspaceCandidate | null;
  previousResult?: unknown;
  updatedAt?: string;
}): ProjectSpecWorkspaceState {
  return {
    version: PROJECT_SPEC_WORKSPACE_VERSION,
    candidate: input?.candidate ?? null,
    ...(input?.previousResult === undefined ? {} : { previousResult: input.previousResult }),
    updatedAt: input?.updatedAt ?? new Date().toISOString(),
  };
}

function causeKey(cause: ProjectSpecWorkspaceCause): string {
  return `${cause.kind ?? "root"}:${cause.code}:${cause.ref ?? ""}:${cause.cause ?? ""}:${cause.path}`;
}

function rootCauseKeys(candidate: ProjectSpecWorkspaceCandidate): string[] {
  return [...new Set(candidate.causes.map(causeKey))].sort();
}

/**
 * Classement déterministe : admissibilité, décisions protégées, étapes
 * franchies, résolution des causes actives, puis aucune régression sur un
 * composant précédemment valide. Comparaison sur codes/références stables,
 * jamais sur la longueur du texte. Une réponse malformée ne gagne jamais.
 */
export function chooseBetterCandidate(
  previous: ProjectSpecWorkspaceCandidate | null,
  candidate: ProjectSpecWorkspaceCandidate | null,
): ProjectSpecWorkspaceCandidate | null {
  if (candidate === null) return previous;
  if (!candidate.admissible) return previous;
  if (previous === null) return candidate;
  if (!previous.admissible) return candidate;
  if (previous.protectedDecisionsOk && !candidate.protectedDecisionsOk) return previous;
  if (!previous.protectedDecisionsOk && candidate.protectedDecisionsOk) return candidate;
  if (candidate.stagesPassed !== previous.stagesPassed)
    return candidate.stagesPassed > previous.stagesPassed ? candidate : previous;
  const previousCauses = new Set(rootCauseKeys(previous));
  const candidateCauses = new Set(rootCauseKeys(candidate));
  const candidateResolves = [...previousCauses].some((key) => !candidateCauses.has(key));
  const candidateRegresses = [...candidateCauses].some((key) => !previousCauses.has(key));
  if (candidateCauses.size < previousCauses.size && !candidateRegresses) return candidate;
  if (!candidateRegresses && !candidateResolves && previousCauses.size === candidateCauses.size) {
    const previousValid = new Set(previous.validComponents);
    const regressed = [...previousValid].some(
      (component) => !candidate.validComponents.includes(component),
    );
    if (regressed) return previous;
    if (candidate.validComponents.length > previous.validComponents.length) return candidate;
    return previous;
  }
  if (candidateRegresses) return previous;
  return previous;
}

/** Réponse JSON incomplète/malformée : ne remplace jamais le candidat courant. */
export function retainCandidateOnIncomplete(
  previous: ProjectSpecWorkspaceCandidate | null,
  rawJson: unknown,
): ProjectSpecWorkspaceCandidate | null {
  if (rawJson === null || rawJson === undefined) return previous;
  return previous;
}

/** Relit un état de travail persisté en revalidant strictement sa forme. */
export function restoreWorkspaceState(raw: unknown): ProjectSpecWorkspaceState | null {
  if (!isRecord(raw)) return null;
  if (raw.version !== PROJECT_SPEC_WORKSPACE_VERSION) return null;
  const candidateRaw = raw.candidate;
  if (candidateRaw === null || candidateRaw === undefined)
    return workspaceState({
      candidate: null,
      ...(raw.previousResult === undefined ? {} : { previousResult: raw.previousResult }),
      ...(typeof raw.updatedAt === "string" ? { updatedAt: raw.updatedAt } : {}),
    });
  if (!isRecord(candidateRaw) || !isRecord(candidateRaw.value)) return null;
  const restored = createWorkspaceCandidate({
    draft: candidateRaw.value,
    causes: Array.isArray(candidateRaw.causes)
      ? (candidateRaw.causes as readonly ProjectSpecWorkspaceCause[])
      : [],
    stagesPassed:
      typeof candidateRaw.stagesPassed === "number" ? Math.trunc(candidateRaw.stagesPassed) : 0,
    protectedDecisionsOk: candidateRaw.protectedDecisionsOk !== false,
  });
  if (restored === null) return null;
  return workspaceState({
    candidate: restored,
    ...(raw.previousResult === undefined ? {} : { previousResult: raw.previousResult }),
    ...(typeof raw.updatedAt === "string" ? { updatedAt: raw.updatedAt } : {}),
  });
}
