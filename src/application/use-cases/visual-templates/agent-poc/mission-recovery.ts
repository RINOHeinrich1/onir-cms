export type MissionFailureKind =
  | "too_many_steps"
  | "candidate"
  | "stale"
  | "constraint"
  | "verification"
  | "temporary"
  | "unknown";

export type MissionRecoveryDecision = {
  action: "retry" | "block";
  reobserve: boolean;
  reason: string;
};

export function classifyMissionFailure(reason: string): MissionFailureKind {
  if (/TOO_MANY_STEPS/i.test(reason)) return "too_many_steps";
  if (/INVALID_CANDIDATE_ID|Candidat inconnu|candidateId/i.test(reason)) return "candidate";
  if (/stale|obsolète|baseHash|base hash/i.test(reason)) return "stale";
  if (/shared|partagé|scope|contrainte|constraint/i.test(reason)) return "constraint";
  if (/Vérification indisponible|verification unavailable/i.test(reason)) return "verification";
  if (/timeout|temporaire|network|réseau|indisponible/i.test(reason)) return "temporary";
  return "unknown";
}

export function decideMissionRecovery(
  kind: MissionFailureKind,
  recoveries: number,
): MissionRecoveryDecision {
  if (kind === "candidate" || kind === "stale" || kind === "temporary") {
    return recoveries < 1
      ? {
          action: "retry",
          reobserve: true,
          reason: "Réobservation puis nouvelle tentative sur un état frais.",
        }
      : {
          action: "block",
          reobserve: false,
          reason: "La récupération automatique a déjà été tentée.",
        };
  }
  if (kind === "too_many_steps") {
    return {
      action: "block",
      reobserve: false,
      reason: "Le plan dépasse la limite : réduire le périmètre ou scinder l’objectif.",
    };
  }
  if (kind === "constraint") {
    return {
      action: "block",
      reobserve: false,
      reason: "Contrainte structurelle : utiliser une stratégie alternative autorisée.",
    };
  }
  if (kind === "verification") {
    return {
      action: "block",
      reobserve: false,
      reason: "Vérification indisponible : aucune progression ne peut être certifiée.",
    };
  }
  return {
    action: "block",
    reobserve: false,
    reason: "Erreur non récupérable automatiquement.",
  };
}
