/** Contrat de lecture des configurations historiques (ADR-0067). Aucun outil runtime. */

export const FICHE_STATUS_MODES = ["hidden_fixed", "internal_filter", "all"] as const;
export type FicheStatusMode = (typeof FICHE_STATUS_MODES)[number];

export function isFicheStatusMode(value: unknown): value is FicheStatusMode {
  return typeof value === "string" && (FICHE_STATUS_MODES as readonly string[]).includes(value);
}

export const FICHE_SORT_MODES = ["fair_rotation", "created_at", "relevance"] as const;
export type FicheSortMode = (typeof FICHE_SORT_MODES)[number];

export function isFicheSortMode(value: unknown): value is FicheSortMode {
  return typeof value === "string" && (FICHE_SORT_MODES as readonly string[]).includes(value);
}

/** Politiques versionnées de l'outil (ADR-0067 §4.9). */
export type FicheSearchToolConfig = {
  /** Activation manuelle de l'outil ; désactivé par défaut. */
  enabled: boolean;
  /** Clés des fiches de collecte interrogées (toutes leurs instances). */
  ficheTypes: string[];
  statusMode: FicheStatusMode;
  fixedStatusKeys: string[];
  sortMode: FicheSortMode;
};
