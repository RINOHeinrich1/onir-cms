import type { EvidenceQuery, PreviewNodeEvidence } from "@/domain/preview-evidence";

export type PreviewDomSource = {
  collect(query: EvidenceQuery): PreviewNodeEvidence[];
};
