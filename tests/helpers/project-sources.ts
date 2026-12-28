import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import { resolutionFixture } from "./project-resolution";

/** Native model structure only; deliberately no local IDs or data. */
export function projectSourceFixture(model: FicheCollecte, recordRef = "external-product") {
  const bundle = resolutionFixture();
  const {
    key,
    label,
    description,
    intent,
    fields,
    statuses,
    renderTemplate,
    instructions,
    retrieval,
  } = model;
  const s = bundle.spec;
  Object.assign(s.dependencies, {
    templates: [],
    models: [
      {
        ref: "catalogue",
        definition: {
          key,
          label,
          description,
          intent,
          fields,
          statuses,
          renderTemplate,
          instructions,
          ...(retrieval ? { retrieval } : {}),
        },
        ownershipPolicy: model.ownershipPolicy ?? "shared",
        scope:
          model.scopeMode === "restricted"
            ? { mode: "restricted", links: ["self"] }
            : { mode: "global" },
        defaultScope:
          model.defaultScopeMode === "restricted"
            ? { mode: "restricted", links: ["self"] }
            : { mode: model.defaultScopeMode ?? "global" },
      },
    ],
    recordReferences: [{ ref: recordRef, modelRef: "catalogue" }],
  });
  Object.assign(s.project.channels.page, { templateRef: null, params: {} });
  Object.assign(s.project.config.informationSources.dataSources, {
    models: {
      catalogue: {
        enabled: true,
        mode: "selected",
        recordRefs: [recordRef],
        fieldUsage: Object.fromEntries(fields.map((f) => [f.name, "context_and_source"])),
      },
    },
  });
  return bundle;
}
