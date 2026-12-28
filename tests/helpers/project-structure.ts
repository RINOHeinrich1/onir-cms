import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import { validateFicheCollecte } from "@/domain/entities/fiche-collecte";
import rich from "../../docs/examples/project-bundle-registered-owner-view-v1.json";
import { projectAccessFixture } from "./project-access";
import { resolutionFixture } from "./project-resolution";

export const structurePolicy = {
  titre: "Consentement C3B1",
  texte: "Consentement de recette synthétique",
  lien: "https://example.invalid/privacy",
  actif: true,
};

export function structureModel(key = "profil-c3b1"): FicheCollecte {
  const validated = validateFicheCollecte({
    ...rich.spec.dependencies.models[2]?.definition,
    key,
    ownershipPolicy: "shared",
  });
  if (!validated.ok) throw Error("profile fixture invalid");
  const field = validated.value.fields[0];
  if (!field) throw Error("profile field missing");
  return {
    ...validated.value,
    id: "PRIVATE_MODEL_A",
    organizationId: "org-a",
    version: 1,
    scopeMode: "global",
    defaultScopeMode: "none",
    chatLinkIds: [],
    defaultChatLinkIds: [],
    retrieval: {
      mode: "index",
      indexFields: [{ name: field.name }],
      maxCandidates: 40,
      maxResults: 5,
    },
    createdBy: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

/** Current definition plus an explicitly definition-only historical version.
 * Native numeric versions/IDs are not included in the portable document. */
export function structureFixture(model = structureModel(), key = "catalog-test") {
  const bundle = projectAccessFixture(model, structurePolicy);
  const template = resolutionFixture(key);
  Object.assign(bundle.spec.project.channels.page, {
    templateRef: "starter-ui",
    params: { title: "Bienvenue" },
  });
  bundle.spec.dependencies.templates = template.spec.dependencies.templates;
  const definition = {
    key: model.key,
    label: model.label,
    description: model.description,
    intent: model.intent,
    fields: model.fields,
    statuses: model.statuses,
    renderTemplate: model.renderTemplate,
    instructions: model.instructions,
  };
  Object.assign(bundle.spec.dependencies, {
    modelVersions: [
      {
        ref: "profil-histoire",
        modelRef: "profil",
        sourceVersion: 7,
        retrievalState: "declared",
        definition,
      },
    ],
  });
  Object.assign(bundle.spec.project, { ai: { mode: "inherit" } });
  return bundle;
}
