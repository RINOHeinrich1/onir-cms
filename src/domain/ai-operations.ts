/** Opérations journalisées, distinctes des usages configurables AI_USAGES. */
export type AiOperationPhase = "immediate" | "deferred" | "unspecified";
export type AiOperationDefinition = {
  label: string;
  category: string;
  phase: AiOperationPhase;
};

export const AI_OPERATIONS = {
  intent: { label: "Analyse d’intention", category: "planification", phase: "immediate" },
  chat_reply: { label: "Génération de réponse", category: "reponse", phase: "immediate" },
  data_source_selection: {
    label: "Recherche unifiée (historique)",
    category: "recherche",
    phase: "unspecified",
  },
  data_source_immediate_selection: {
    label: "Recherche unifiée immédiate",
    category: "recherche",
    phase: "immediate",
  },
  data_source_deferred_selection: {
    label: "Recherche unifiée différée",
    category: "recherche",
    phase: "deferred",
  },
  source_enrichment_selection: {
    label: "Sélection des compléments",
    category: "recherche",
    phase: "deferred",
  },
  knowledge_selection: {
    label: "Sélection historique des connaissances",
    category: "recherche",
    phase: "immediate",
  },
  media_selection: {
    label: "Sélection historique des médias",
    category: "recherche",
    phase: "unspecified",
  },
  fiche_detection: { label: "Détection de fiche", category: "collecte", phase: "immediate" },
  search_v2_plan: { label: "Search V2 — planification", category: "recherche", phase: "immediate" },
  search_v2_repair: { label: "Search V2 — correction", category: "recherche", phase: "immediate" },
  search_plan: { label: "Plan de recherche", category: "recherche", phase: "unspecified" },
  field_extraction: { label: "Extraction de champs", category: "collecte", phase: "unspecified" },
  fiche_extraction: { label: "Extraction de fiche", category: "collecte", phase: "unspecified" },
  conversation_summary: {
    label: "Résumé de conversation",
    category: "assistance",
    phase: "unspecified",
  },
  reply_suggestion: {
    label: "Suggestion de réponse",
    category: "assistance",
    phase: "unspecified",
  },
  agent_conversation_turn: {
    label: "Tour agentique",
    category: "assistance",
    phase: "unspecified",
  },
  agent_failure_explanation: {
    label: "Explication agentique",
    category: "assistance",
    phase: "unspecified",
  },
  model_test: { label: "Test de modèle", category: "configuration", phase: "unspecified" },
  response: { label: "Réponse (générique)", category: "reponse", phase: "unspecified" },
  extraction: { label: "Extraction (générique)", category: "collecte", phase: "unspecified" },
  selection: { label: "Sélection (générique)", category: "recherche", phase: "unspecified" },
  summary: { label: "Résumé (générique)", category: "assistance", phase: "unspecified" },
  assistant: { label: "Assistant interne", category: "assistance", phase: "unspecified" },
  other: { label: "Autre opération", category: "autre", phase: "unspecified" },
} as const satisfies Record<string, AiOperationDefinition>;

export type AiOperationKey = keyof typeof AI_OPERATIONS;

/** Nouvelles opérations du runtime : une clé connue, sans fermer le journal aux extensions. */
export function aiOperation(key: AiOperationKey): AiOperationKey {
  return key;
}

export function describeAiOperation(key: string): AiOperationDefinition {
  if (Object.hasOwn(AI_OPERATIONS, key)) return AI_OPERATIONS[key as AiOperationKey];
  return { label: key || "Opération sans nom", category: "autre", phase: "unspecified" };
}

export const AI_OPERATION_PHASE_LABELS: Record<AiOperationPhase, string> = {
  immediate: "Immédiate",
  deferred: "Différée",
  unspecified: "Non déterminée / hors phase",
};

export type AiOperationUsage = {
  operation: string;
  usageRecords: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
};

export function summarizeAiOperations(rows: readonly AiOperationUsage[]) {
  const byPhase: Record<AiOperationPhase, number> = { immediate: 0, deferred: 0, unspecified: 0 };
  let totalTokens = 0;
  for (const row of rows) {
    totalTokens += row.totalTokens;
    byPhase[describeAiOperation(row.operation).phase] += row.totalTokens;
  }
  return { totalTokens, byPhase };
}
