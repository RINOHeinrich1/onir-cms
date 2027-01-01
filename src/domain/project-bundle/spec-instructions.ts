import { TEMPLATE_FIELD_TYPES } from "@/domain/entities/chat-template";
import {
  MAX_STATUS_COLOR,
  MAX_STATUS_LABEL,
  STATUS_KEY_PATTERN,
} from "@/domain/entities/fiche-status";
import {
  MAX_TEMPLATE_PARAM_STRING,
  MAX_TEMPLATE_PARAMS,
  TEMPLATE_PARAM_TYPES,
} from "@/domain/template-params";

export const PROJECT_SPEC_CONTRACT_EXAMPLE = {
  metadata: {
    name: "Catalogue formations",
    description: "Catalogue synthétique de formations professionnelles",
    language: "fr",
  },
  project: {
    label: "Centre de formation",
    mission: "hybrid",
    behaviorMode: "guided",
    collectionMode: "ai",
    systemPrompt: "Réponds de manière synthétique et conforme au catalogue.",
    simple: {
      role: "Assistant",
      objective: "Présenter les formations",
      language: { mode: "auto" },
      tone: "neutre",
      guardrails: [],
      extraInstructions: "",
    },
    replyMaxTokens: 400,
    fallback: {
      enabled: true,
      intro: "Service momentanément indisponible.",
      questions: [],
      showCollectionForm: true,
    },
    privacy: null,
    templateParams: {},
    channels: { page: { enabled: true, theme: {} } },
  },
  models: [
    {
      key: "formations",
      label: "Formation",
      description: "Catalogue synthétique des formations",
      intent: "Présenter les formations",
      fields: [
        { name: "titre", label: "Titre", type: "text", required: true },
        {
          name: "niveau",
          label: "Niveau",
          type: "select",
          required: false,
          options: ["debutant", "avance"],
        },
        {
          name: "sessions",
          label: "Sessions",
          type: "tableau_de_fiches",
          required: false,
          ficheKey: "sessions",
        },
      ],
      statuses: [
        {
          key: "draft",
          label: "Brouillon",
          color: "#a0aec0",
          isDefault: true,
        },
        {
          key: "published",
          label: "Publié",
          color: "#2f855a",
        },
      ],
      renderTemplate: "{{titre}} — {{niveau}}",
      instructions: "Rédiger des descriptions factuelles.",
      ownershipPolicy: "shared",
      role: null,
    },
    {
      key: "sessions",
      label: "Session",
      description: "Catalogue synthétique des sessions",
      intent: "Présenter les prochaines sessions",
      fields: [
        { name: "date_debut", label: "Début", type: "date", required: true },
        { name: "places", label: "Places", type: "integer", required: false },
      ],
      statuses: [],
      renderTemplate: "{{date_debut}} — {{places}}",
      instructions: "Rédiger des dates factuelles.",
      ownershipPolicy: "shared",
      role: null,
    },
  ],
  sources: [
    {
      modelKey: "formations",
      enabled: true,
      mode: "all",
      fieldUsage: { titre: "context_and_source", niveau: "context" },
      recordRefs: [],
    },
  ],
  views: [],
  ficheBindings: [],
  reuse: [],
} as const;

export function buildProjectSpecInstructions(): string {
  const example = JSON.stringify(PROJECT_SPEC_CONTRACT_EXAMPLE);
  return [
    "Contrat de brouillon ProjectSpec (schéma natif strict) :",
    "- Réponds uniquement par un objet JSON strict avec exactement metadata, project, models, sources, views, ficheBindings (optionnel, [] par défaut), reuse (optionnel, [] par défaut).",
    `- Clés de modèle : kebab-case (^[a-z][a-z0-9-]{0,79}$), uniques ; clés d'alias de réutilisation uniques et distinctes des clés de modèle.`,
    `- Noms de champ : snake_case (lettres, chiffres, _), types acceptés : ${TEMPLATE_FIELD_TYPES.join("|")}.`,
    "- Champ select ou multi : options est un tableau de CHAÎNES (jamais d'objets {value,label}).",
    "- Champ fiche ou tableau_de_fiches : ficheKey référence la clé d'un autre modèle déclaré ; les références entre modèles (binding, item imbriqué) utilisent modelRef=<clé> et modelVersionRef=<clé>-v1.",
    '- renderTemplate est OBLIGATOIRE et non vide (ex. "{{titre}}").',
    `- Statuts : clé de statut conforme à ${STATUS_KEY_PATTERN.source} (minuscules, chiffres, soulignement ; jamais de tiret), libellé <= ${MAX_STATUS_LABEL}, couleur <= ${MAX_STATUS_COLOR}. Sans cycle de statut, statuses vaut [] (ne pas inventer de statut). Avec cycle, chaque clé est unique et EXACTEMENT un statut porte isDefault: true (jamais la clé "default").`,
    "- Les liaisons de fiches (provider fiche_model) vont exclusivement dans ficheBindings, avec contractKey/surface/modelKey/mapping ; les liaisons de vues (provider business_view) vont dans views[].binding, avec contractKey/surface/attachment.",
    "- Chaque binding référence un contrat du template fourni, sur la surface active du cadrage ; aucun doublon de contrat par surface.",
    `- Paramètres template : uniquement les clés du schéma fourni (${MAX_TEMPLATE_PARAMS} maximum, chaînes <= ${MAX_TEMPLATE_PARAM_STRING}); types ${TEMPLATE_PARAM_TYPES.join("|")}; les valeurs par défaut du manifeste s'appliquent côté serveur si un paramètre est omis.`,
    "- Exemple valide (statuts avec un seul isDefault, select en chaînes, référence entre modèles par clé) :",
    example,
  ].join("\n");
}
