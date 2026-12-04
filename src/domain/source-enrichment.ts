import { MAX_CONVERSATION_SOURCES } from "@/domain/conversation-sources";

/** État public ; aucun identifiant de plan ni valeur en attente n'est exposé. */
export type SourceEnrichmentStatus = "pending" | "completed" | "empty";
export type DeferredSourceRef = { id: string; modelKey: string; digest: string };
export type PendingSourceEnrichment = {
  type: "source_enrichment";
  contractVersion: 1;
  status: "pending";
  configId: string;
  refs: DeferredSourceRef[];
};
export type SourceEnrichmentBlock =
  | PendingSourceEnrichment
  | {
      type: "source_enrichment";
      contractVersion: 1;
      status: "completed" | "empty";
    };

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Un bloc invalide ne devient jamais une tâche. Pas de données métier dans le plan. */
export function parseSourceEnrichmentBlock(value: unknown): SourceEnrichmentBlock | null {
  if (!record(value) || value.type !== "source_enrichment" || value.contractVersion !== 1)
    return null;
  if (value.status === "completed" || value.status === "empty") {
    return { type: "source_enrichment", contractVersion: 1, status: value.status };
  }
  if (
    value.status !== "pending" ||
    typeof value.configId !== "string" ||
    !value.configId ||
    value.configId.length > 120 ||
    !Array.isArray(value.refs) ||
    value.refs.length === 0 ||
    value.refs.length > MAX_CONVERSATION_SOURCES
  )
    return null;
  const refs: DeferredSourceRef[] = [];
  const seen = new Set<string>();
  for (const ref of value.refs) {
    if (
      !record(ref) ||
      typeof ref.id !== "string" ||
      !ref.id ||
      ref.id.length > 120 ||
      typeof ref.modelKey !== "string" ||
      !ref.modelKey ||
      ref.modelKey.length > 120 ||
      typeof ref.digest !== "string" ||
      !/^[a-f0-9]{64}$/.test(ref.digest)
    )
      return null;
    const key = JSON.stringify([ref.modelKey, ref.id]);
    if (seen.has(key)) return null;
    seen.add(key);
    refs.push({ id: ref.id, modelKey: ref.modelKey, digest: ref.digest });
  }
  return {
    type: "source_enrichment",
    contractVersion: 1,
    status: "pending",
    configId: value.configId,
    refs,
  };
}
