import { createHash } from "node:crypto";
import { TEMPLATE_HOST_PROTOCOL } from "@/domain/entities/visual-template";

/** Fixture synthétique uniquement : Natural World 1.3.0 n'est pas disponible
 * localement (seule une fixture 1.1.0 existe dans le dépôt). Ne rien extrapoler
 * au package réel. Aucune donnée d'inscription ni donnée personnelle. */
export const A2DM_SYNTHETIC_NOTE =
  "Fixture synthétique A2DM (label synthétique ; Natural World 1.3.0 non disponible localement).";

const ENTRY = "customElements.define('onir-a2dm-synthetic', class extends HTMLElement {});";
const ENTRY_INTEGRITY = `sha256-${createHash("sha256").update(ENTRY).digest("base64")}`;

export function a2dmGalleryContract() {
  return {
    key: "gallery",
    label: "Galerie de formations",
    description: "Liste synthétique de formations (lecture seule, aucune inscription)",
    version: 1,
    provider: "fiche_model" as const,
    loading: "lazy" as const,
    inputs: [],
    schema: {
      type: "object" as const,
      properties: {
        items: {
          type: "array" as const,
          items: {
            type: "object" as const,
            properties: {
              title: { type: "string" as const },
              summary: { type: "string" as const },
              level: { type: "string" as const, enum: ["debutant", "avance"] },
            },
            required: ["title", "summary"],
          },
        },
      },
      required: ["items"],
      additionalProperties: false,
    },
  };
}

export function a2dmSessionsViewContract() {
  return {
    key: "sessions",
    label: "Sessions de formation",
    description: "Prochaines sessions synthétiques (lecture via vue métier)",
    version: 1,
    provider: "business_view" as const,
    loading: "lazy" as const,
    inputs: [],
    schema: {
      type: "object" as const,
      properties: {
        columns: { type: "array" as const, items: { type: "object" as const } },
        rowCount: { type: "integer" as const },
      },
      required: ["columns", "rowCount"],
      additionalProperties: false,
    },
  };
}

export function a2dmTemplateManifest(
  mode: "gallery-only" | "gallery-and-collect" = "gallery-only",
) {
  const collect = mode === "gallery-and-collect";
  return {
    schemaVersion: 1,
    kind: "template" as const,
    id: collect ? "a2dm-synthetic-gallery-form" : "a2dm-synthetic-gallery",
    name: collect ? "A2DM synthétique (galerie + formulaire)" : "A2DM synthétique (galerie)",
    description: A2DM_SYNTHETIC_NOTE,
    version: "1.0.0",
    publisher: { id: "onirtech", name: "ONIRTECH", trustLevel: "official" as const },
    compatibility: { hostProtocol: TEMPLATE_HOST_PROTOCOL },
    ui: {
      mode: "web-component" as const,
      entry: "index.js",
      element: "onir-a2dm-synthetic",
      integrity: ENTRY_INTEGRITY,
      shadowDom: "open" as const,
    },
    capabilities: collect
      ? (["messages", "theme", "data", "modelForm"] as const)
      : (["messages", "theme", "data"] as const),
    identificationModes: ["anonymous", "contact", "internal"] as const,
    recommendation: {
      scope: "specialized",
      orientations: ["website", "assistant"],
      useCases: ["Catalogue de formations", "Demande d'inscription ou de devis"],
    },
    network: [],
    params: [
      {
        key: "title",
        label: "Titre",
        description: "Titre affiché du catalogue",
        type: "string" as const,
        default: "A2DM Formation",
        maxLength: 120,
      },
      {
        key: "theme_color",
        label: "Couleur principale",
        description: "Couleur d'accent",
        type: "color" as const,
        default: "#0f766e",
      },
      {
        key: "hero",
        label: "Bandeau",
        description: "Textes du bandeau",
        type: "object" as const,
        default: { heading: "Formations professionnelles", show_cta: true },
        properties: [
          {
            key: "heading",
            label: "Titre du bandeau",
            description: "Titre principal",
            type: "string" as const,
            default: "Formations professionnelles",
          },
          {
            key: "show_cta",
            label: "Afficher l'appel à l'action",
            description: "Visibilité du bouton",
            type: "boolean" as const,
            default: true,
          },
        ],
      },
    ],
    data: {
      contracts: collect
        ? [a2dmGalleryContract(), a2dmSessionsViewContract()]
        : [a2dmGalleryContract()],
    },
  };
}

export function a2dmDraft(
  options: {
    statuses?: "valid" | "missing_default" | "invalid_key";
    galleryBinding?: boolean;
    sessionsView?: boolean;
    collectModel?: boolean;
  } = {},
) {
  const statusesOption = options.statuses ?? "valid";
  const statuses =
    statusesOption === "valid"
      ? [
          { key: "draft", label: "Brouillon", color: "#a0aec0", isDefault: true },
          { key: "published", label: "Publié", color: "#2f855a" },
        ]
      : statusesOption === "missing_default"
        ? [
            { key: "draft", label: "Brouillon", color: "#a0aec0" },
            { key: "published", label: "Publié", color: "#2f855a" },
          ]
        : [
            { key: "en-attente", label: "En attente", color: "#a0aec0", isDefault: true },
            { key: "published", label: "Publié", color: "#2f855a" },
          ];
  const formations = {
    key: "formations",
    label: "Formation",
    description: "Catalogue synthétique des formations",
    intent: "Présenter les formations",
    fields: [
      { name: "titre", label: "Titre", type: "text", required: true },
      { name: "resume", label: "Résumé", type: "text", required: true },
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
    statuses,
    renderTemplate: "{{titre}} — {{resume}}",
    instructions: "Descriptions factuelles synthétiques.",
    ownershipPolicy: "shared",
    role: null,
  };
  const sessions = {
    key: "sessions",
    label: "Session",
    description: "Sessions synthétiques",
    intent: "Présenter les prochaines sessions",
    fields: [
      { name: "date_debut", label: "Début", type: "date", required: true },
      { name: "places", label: "Places", type: "integer", required: false },
    ],
    statuses: [],
    renderTemplate: "{{date_debut}} — {{places}}",
    instructions: "Dates factuelles synthétiques.",
    ownershipPolicy: "shared",
    role: null,
  };
  const demandes = {
    key: "demandes",
    label: "Demande",
    description: "Demandes d'inscription ou de devis synthétiques",
    intent: "Enregistrer une demande",
    fields: [
      { name: "nom", label: "Nom", type: "text", required: true },
      { name: "email", label: "Email", type: "email", required: true },
      { name: "message", label: "Message", type: "textarea", required: false },
    ],
    statuses: [],
    renderTemplate: "{{nom}} — {{email}}",
    instructions: "Ne pas exposer publiquement les demandes.",
    ownershipPolicy: "shared",
    role: null,
  };
  const equipe = {
    key: "equipe",
    label: "Membre d'équipe",
    description: "Équipe pédagogique synthétique",
    intent: "Présenter l'équipe",
    fields: [
      { name: "nom", label: "Nom", type: "text", required: true },
      { name: "role", label: "Rôle", type: "text", required: true },
    ],
    statuses: [],
    renderTemplate: "{{nom}} — {{role}}",
    instructions: "Présentations factuelles synthétiques.",
    ownershipPolicy: "shared",
    role: null,
  };
  const models = [formations, sessions, equipe, ...(options.collectModel ? [demandes] : [])];
  const sourceModels = options.collectModel
    ? ["formations", "sessions", "demandes"]
    : ["formations", "sessions"];
  return {
    metadata: {
      name: "A2DM Formation synthétique",
      description: "Site de présentation et collecte de demandes synthétiques",
      language: "fr",
    },
    project: {
      label: "A2DM Formation",
      ...(options.collectModel ? { collectionModelKeys: ["demandes"] } : {}),
      mission: options.collectModel ? "hybrid" : "inform",
      behaviorMode: "guided",
      collectionMode: "ai",
      systemPrompt: "Réponds uniquement à partir des informations synthétiques fournies.",
      simple: {
        role: "Assistant du centre de formation",
        objective: "Informer sur les formations et recueillir les demandes",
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
        showCollectionForm: options.collectModel === true,
      },
      privacy: null,
      templateParams: {},
      channels: { page: { enabled: true, theme: {} } },
    },
    models,
    sources: sourceModels.map((modelKey) => ({
      modelKey,
      enabled: true,
      mode: "all",
      fieldUsage: Object.fromEntries(
        models
          .find((model) => model.key === modelKey)!
          .fields.map((field) => [
            field.name,
            field.type === "date" || field.type === "integer" ? "context" : "context_and_source",
          ]),
      ),
      recordRefs: [],
    })),
    views: options.sessionsView
      ? [
          {
            key: "prochaines-sessions",
            title: "Prochaines sessions",
            question: "Quelles sont les prochaines sessions ?",
            modelKey: "sessions",
            parameterContractVersion: 1,
            plan: {
              dslVersion: 1,
              kind: "plan",
              plan: {
                source: { modelId: "model:sessions" },
                select: [
                  { alias: "date_debut", expr: { kind: "field", field: "date_debut" } },
                  { alias: "places", expr: { kind: "field", field: "places" } },
                ],
              },
              testVariables: {},
            },
            visualization: { version: 1, kind: "table", source: "table" },
            binding: {
              contractKey: "sessions",
              surface: "page",
              attachment: {
                enabled: true,
                surfaces: ["page"],
                parameterBindings: [],
                runtimeDefaults: {},
                exposedColumns: ["date_debut", "places"],
                cacheTtlSeconds: 30,
              },
            },
          },
        ]
      : [],
    ficheBindings:
      options.galleryBinding === false
        ? []
        : [
            {
              contractKey: "gallery",
              surface: "page",
              modelKey: "formations",
              mapping: {
                collection: "items",
                item: {
                  title: { kind: "field", field: "titre" },
                  summary: { kind: "field", field: "resume" },
                  level: { kind: "field", field: "niveau" },
                },
              },
              conditions: [],
              maxRows: 50,
            },
          ],
    reuse: [],
  };
}
