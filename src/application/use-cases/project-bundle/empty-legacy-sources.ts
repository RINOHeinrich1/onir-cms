import type { ProjectSpec } from "@/domain/project-bundle/contracts";

// Required by onir.project-bundle v1. Keep the compatibility data inert.
// A fresh object per bundle prevents cross-request mutations.
export function emptyLegacySources(): ProjectSpec["project"]["legacySources"] {
  return {
    kind: "explicit" as const,
    flags: { connaissances: false, phototheque: false, lien: false },
    fiches: {
      enabled: false,
      modelRefs: [],
      statusMode: "all" as const,
      fixedStatusKeys: [],
      sortMode: "relevance" as const,
      label: "Fiches",
      usageHint: "",
      matchMode: "strict" as const,
    },
    connaissances: {
      enabled: false,
      selection: { mode: "selected" as const, refs: [] },
      maxEntries: 10,
    },
    medias: {
      enabled: false,
      types: ["photo" as const],
      selection: { mode: "selected" as const, refs: [] },
      access: "on_demand" as const,
      maxResults: 3,
    },
    modelSources: null,
  };
}
