import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import {
  FICHE_RETRIEVAL_MODES,
  type FicheIndexField,
  type FicheRetrievalConfig,
} from "@/domain/fiche-retrieval";

export const FALLBACK_RETRIEVAL: FicheRetrievalConfig = {
  mode: "index",
  indexFields: [{ name: "titre", label: "Titre" }],
  maxCandidates: 40,
  maxResults: 5,
};

function positive(value: unknown, fallback: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(1, Math.min(max, Math.trunc(value)))
    : fallback;
}

function field(value: unknown): FicheIndexField | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.name !== "string" || record.name.trim() === "") return null;
  return {
    name: record.name.trim(),
    ...(typeof record.label === "string" ? { label: record.label } : {}),
    ...(record.multiple === true ? { multiple: true } : {}),
  };
}

/** Normalise un retrieval stocké en JSONB ; null si inexploitable. */
export function parseRetrieval(value: unknown): FicheRetrievalConfig | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!FICHE_RETRIEVAL_MODES.includes(record.mode as never)) return null;
  const fields = Array.isArray(record.indexFields)
    ? record.indexFields.flatMap((entry) => {
        const parsed = field(entry);
        return parsed === null ? [] : [parsed];
      })
    : [];
  if (fields.length === 0) return null;
  return {
    mode: record.mode as FicheRetrievalConfig["mode"],
    indexFields: fields,
    maxCandidates: positive(record.maxCandidates, FALLBACK_RETRIEVAL.maxCandidates ?? 40, 40),
    maxResults: positive(record.maxResults, FALLBACK_RETRIEVAL.maxResults ?? 5, 50),
    ...(record.fallback === "index" || record.fallback === "title"
      ? { fallback: record.fallback }
      : {}),
  };
}

/** Retrieval du modèle par défaut, ou fallback safe. */
export async function loadModelRetrieval(
  deps: { ficheCollectes?: FicheCollecteRepository },
  organizationId: string,
  key: "connaissances" | "photos" | "liens",
): Promise<FicheRetrievalConfig> {
  if (deps.ficheCollectes === undefined) return FALLBACK_RETRIEVAL;
  const models = await deps.ficheCollectes.list(organizationId);
  const model = models.find((entry) => entry.key === key);
  const parsed = parseRetrieval(model?.retrieval);
  return parsed ?? { ...FALLBACK_RETRIEVAL, indexFields: [{ name: "titre", label: "Titre" }] };
}
