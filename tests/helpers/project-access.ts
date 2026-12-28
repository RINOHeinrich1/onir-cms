import type { ConfidentialiteInput } from "@/domain/entities/confidentialite";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import { resolutionFixture } from "./project-resolution";

/** Portable fixture built from a native model's public definition only.
 * No local UUID, record, user, session or profile contents are exported. */
export function projectAccessFixture(model: FicheCollecte, privacy: ConfidentialiteInput) {
  const bundle = resolutionFixture();
  const s = bundle.spec;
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
  Object.assign(s.dependencies, {
    templates: [],
    models: [
      {
        ref: "profil",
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
        ownershipPolicy: "shared",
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
    privacyPolicies: [
      {
        ref: "consent",
        titre: privacy.titre,
        texte: privacy.texte,
        lien: privacy.lien,
        actif: privacy.actif,
      },
    ],
  });
  Object.assign(s.project.channels.page, {
    templateRef: null,
    params: {},
    identificationMode: "registered",
    privacyRef: "consent",
  });
  Object.assign(s.project.registration, {
    kind: "explicit",
    approvalRequired: true,
    twoFactorRequired: true,
    profileModelRef: "profil",
  });
  return bundle;
}
