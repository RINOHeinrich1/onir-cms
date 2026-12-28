import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import { validateFicheCollecte } from "@/domain/entities/fiche-collecte";
import type { ProjectDecisionDraft } from "@/domain/project-bundle/decision-draft";
import rich from "../../docs/examples/project-bundle-registered-owner-view-v1.json";
import { addFicheBinding, ficheContract, viewContract, viewFixture } from "./project-views";

export function functionalModel(key = "functional-sales"): FicheCollecte {
  const validated = validateFicheCollecte({
    ...rich.spec.dependencies.models[0]?.definition,
    key,
    ownershipPolicy: "shared",
  });
  if (!validated.ok) throw Error("functional model fixture");
  return {
    ...validated.value,
    id: "00000000-0000-4000-8000-000000000042",
    organizationId: "org-a",
    version: 1,
    scopeMode: "global",
    defaultScopeMode: "global",
    chatLinkIds: [],
    defaultChatLinkIds: [],
    retrieval: {
      mode: "index",
      indexFields: [{ name: "nom" }],
      maxCandidates: 40,
      maxResults: 5,
    },
    createdBy: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

export const functionalContracts = () => ({
  data: { contracts: [viewContract(), ficheContract()] },
});

export function functionalFixture(model = functionalModel(), key = "catalog-test") {
  const bundle = viewFixture(key, model);
  const s = bundle.spec;
  // Version history is definition-only. Deliberately different provenance
  // from the native version number, so matching never trusts sourceVersion.
  delete s.dependencies.modelVersions[0].definition.retrieval;
  s.dependencies.modelVersions[0].sourceVersion = 73;
  addFicheBinding(bundle);
  s.records = [
    {
      ref: "delivered",
      modelRef: "sales-model",
      modelVersionRef: "sales-v1",
      scope: { mode: "restricted", links: ["self"] },
      data: { nom: "PRIVATE_DELIVERED_PAYLOAD", prix: 10, description: "Test" },
      archivee: false,
    },
  ];
  s.project.config.informationSources.dataSources.models = {
    "sales-model": {
      enabled: true,
      mode: "selected",
      recordRefs: ["delivered"],
      fieldUsage: { nom: "context_and_source", prix: "context", description: "excluded" },
    },
  };
  return bundle;
}
export const functionalChoices = (draft: ProjectDecisionDraft) =>
  draft.decisions.flatMap((d) =>
    d.state === "choice_required" ? d.allowedActions.map((action) => ({ key: d.key, action })) : [],
  );
