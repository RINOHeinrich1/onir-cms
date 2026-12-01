import type { PreviewDomSource } from "@/application/ports/preview-dom-source";
import {
  buildEvidenceQuery,
  type EvidenceConfidence,
  evidenceConfidence,
  type PreviewCandidate,
  rankPreviewCandidates,
} from "@/domain/preview-evidence";

export type PreviewEvidenceSearchResult = {
  candidates: PreviewCandidate[];
  confidence: EvidenceConfidence;
};

export function searchPreviewEvidence(
  source: PreviewDomSource,
  changes: Array<{ before: unknown; after: unknown }>,
  options: { maxCandidates?: number } = {},
): PreviewEvidenceSearchResult {
  const query = buildEvidenceQuery(changes);
  const nodes = source.collect(query);
  const candidates = rankPreviewCandidates(nodes, query).slice(0, options.maxCandidates ?? 20);
  return { candidates, confidence: evidenceConfidence(candidates) };
}
