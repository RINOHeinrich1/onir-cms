export type DecisionGuidanceAction = Readonly<{
  code: string;
  label: string;
  parameter?: string;
}>;

export type DecisionGuidanceEntry = Readonly<{
  title: string;
  message: string;
  actions: readonly DecisionGuidanceAction[];
}>;

export type DecisionGuidance = Readonly<{ code: string } & DecisionGuidanceEntry>;

const sharedCatalogueAction: DecisionGuidanceAction = {
  code: "decision.choose_shared_catalogue",
  label: "Garder le catalogue public (partagé)",
};
const registeredSpaceAction: DecisionGuidanceAction = {
  code: "decision.choose_registered_space",
  label: "Créer un espace inscrit",
};
const registrationAction: DecisionGuidanceAction = {
  code: "decision.set_registration_policy",
  label: "Définir l’approbation et la 2FA",
};
const profileAction: DecisionGuidanceAction = {
  code: "decision.set_profile_model",
  label: "Choisir le modèle de profil partagé",
};
const sharedProfileAction: DecisionGuidanceAction = {
  code: "decision.set_model_ownership",
  label: "Rendre le profil partagé",
};
const ownershipAction: DecisionGuidanceAction = {
  code: "decision.set_model_ownership",
  label: "Attribuer un propriétaire au modèle",
};
const identificationAction: DecisionGuidanceAction = {
  code: "decision.set_identification_mode",
  label: "Définir le mode d’accès",
};

const TABLE: Readonly<Record<string, DecisionGuidanceEntry>> = {
  "decision.owner_requires_registered_page": {
    title: "Catalogue public ou espace privé ?",
    message:
      "Vos fiches seraient privées par utilisateur alors que ce site est public. Gardez le catalogue public (partagé) ou créez un espace inscrit.",
    actions: [sharedCatalogueAction, registeredSpaceAction],
  },
  "decision.registration_missing": {
    title: "Définir la sécurité des comptes",
    message:
      "Précisez si une approbation et une double authentification sont nécessaires pour les inscriptions.",
    actions: [registrationAction],
  },
  "requirement.registration": {
    title: "Définir la sécurité des comptes",
    message:
      "Précisez si une approbation et une double authentification sont nécessaires pour les inscriptions.",
    actions: [registrationAction],
  },
  "decision.profile_missing": {
    title: "Choisir le modèle de profil",
    message: "Sélectionnez le modèle de profil partagé utilisé par les utilisateurs inscrits.",
    actions: [profileAction],
  },
  "requirement.profile": {
    title: "Choisir le modèle de profil",
    message: "Sélectionnez le modèle de profil partagé utilisé par les utilisateurs inscrits.",
    actions: [profileAction],
  },
  "decision.profile_not_shared": {
    title: "Profil partagé requis",
    message: "Le modèle de profil doit être partagé et non privé par utilisateur.",
    actions: [sharedProfileAction],
  },
  "requirement.profile_shared": {
    title: "Profil partagé requis",
    message: "Le modèle de profil doit être partagé et non privé par utilisateur.",
    actions: [sharedProfileAction],
  },
  "decision.profile_owner": {
    title: "Profil partagé requis",
    message: "Le modèle de profil ne peut pas être privé par utilisateur.",
    actions: [sharedProfileAction],
  },
  "decision.ownership_missing": {
    title: "Attribuer un propriétaire au modèle",
    message: "Chaque modèle de fiches doit préciser s’il est partagé ou privé par utilisateur.",
    actions: [ownershipAction],
  },
  "requirement.ownership": {
    title: "Attribuer un propriétaire au modèle",
    message: "Chaque modèle de fiches doit préciser s’il est partagé ou privé par utilisateur.",
    actions: [ownershipAction],
  },
  "decision.conflict": {
    title: "Décision en double",
    message: "Deux décisions portent sur le même réglage. Conservez une seule valeur.",
    actions: [{ code: "decision.resolve_conflict", label: "Corriger le réglage en double" }],
  },
  "decision.model_ref.unknown": {
    title: "Modèle inconnu",
    message: "Une décision vise un modèle qui n’existe pas dans le projet.",
    actions: [{ code: "decision.declare_resource", label: "Choisir un modèle existant" }],
  },
  "decision.profile_ref.unknown": {
    title: "Profil inconnu",
    message: "Le modèle de profil choisi n’existe pas dans le projet.",
    actions: [profileAction],
  },
  "decision.identification_missing": {
    title: "Définir le mode d’accès",
    message: "Choisissez qui peut accéder au site ou à l’assistant.",
    actions: [identificationAction],
  },
  "framing.criteria.identificationMode": {
    title: "Mode d’accès incohérent",
    message: "Le mode d’accès doit être défini une seule fois, de façon cohérente.",
    actions: [identificationAction],
  },
  decision_identification_contradiction: {
    title: "Mode d’accès incohérent",
    message: "Le mode d’accès doit être défini une seule fois, de façon cohérente.",
    actions: [identificationAction],
  },
  "requirement.identification": {
    title: "Définir le mode d’accès",
    message:
      "Choisissez qui peut accéder au site ou à l’assistant : public, contact, code, interne ou compte inscrit.",
    actions: [identificationAction],
  },
  "requirement.widget_identification": {
    title: "Définir l’accès du widget",
    message: "Choisissez le mode d’accès du widget.",
    actions: [
      {
        code: "decision.set_identification_mode",
        label: "Définir l’accès du widget",
        parameter: "widget",
      },
    ],
  },
  "requirement.deferred_acceptance": {
    title: "Accepter les fonctionnalités différées",
    message:
      "Confirmez explicitement que les fonctionnalités différées ne seront pas incluses dans cette version.",
    actions: [
      { code: "decision.accept_deferred", label: "Accepter les fonctionnalités différées" },
    ],
  },
  deferred_features_not_accepted: {
    title: "Accepter les fonctionnalités différées",
    message:
      "Confirmez explicitement que les fonctionnalités différées ne seront pas incluses dans cette version.",
    actions: [
      { code: "decision.accept_deferred", label: "Accepter les fonctionnalités différées" },
    ],
  },
  "requirement.questions": {
    title: "Répondre à la question en attente",
    message: "Répondez à la question de cadrage suivante avant de confirmer.",
    actions: [{ code: "decision.answer_question", label: "Répondre à la question" }],
  },
  open_questions: {
    title: "Répondre à la question en attente",
    message: "Répondez à la question de cadrage suivante avant de confirmer.",
    actions: [{ code: "decision.answer_question", label: "Répondre à la question" }],
  },
  decision_spec_identification_mismatch: {
    title: "Mode d’accès à vérifier",
    message: "La configuration assemblée ne correspond pas au mode d’accès confirmé.",
    actions: [identificationAction],
  },
  decision_spec_registration_mismatch: {
    title: "Inscriptions à vérifier",
    message: "La configuration assemblée ne correspond pas à la politique d’inscription confirmée.",
    actions: [registrationAction],
  },
  decision_spec_profile_mismatch: {
    title: "Profil à vérifier",
    message: "La configuration assemblée ne correspond pas au modèle de profil confirmé.",
    actions: [profileAction],
  },
  decision_spec_ownership_mismatch: {
    title: "Propriété à vérifier",
    message: "La configuration assemblée ne correspond pas à la propriété confirmée des modèles.",
    actions: [ownershipAction],
  },
  decision_spec_profile_not_shared: {
    title: "Profil partagé requis",
    message: "Le modèle de profil assemblé doit être partagé.",
    actions: [sharedProfileAction],
  },
};

const FALLBACK: DecisionGuidanceEntry = {
  title: "Point de cadrage à vérifier",
  message: "Un élément du cadrage doit être précisé ou corrigé avant de confirmer le projet.",
  actions: [{ code: "decision.review_framing", label: "Vérifier le cadrage" }],
};

export const DECISION_GUIDANCE_CODES = Object.keys(TABLE) as readonly string[];

export function decisionGuidanceFor(code: string): DecisionGuidance {
  const entry = Object.hasOwn(TABLE, code) ? TABLE[code] : undefined;
  const value = entry ?? FALLBACK;
  return {
    code: Object.hasOwn(TABLE, code) ? code : "generic",
    title: value.title,
    message: value.message,
    actions: value.actions,
  };
}

export function decisionGuidanceMessage(code: string): string {
  const guidance = decisionGuidanceFor(code);
  return `${guidance.title} ${guidance.message}`;
}

export function decisionGuidanceForCodes(codes: readonly string[]): DecisionGuidance {
  for (const code of codes) {
    const guidance = decisionGuidanceFor(code);
    if (guidance.code !== "generic") return guidance;
  }
  return decisionGuidanceFor("generic");
}
