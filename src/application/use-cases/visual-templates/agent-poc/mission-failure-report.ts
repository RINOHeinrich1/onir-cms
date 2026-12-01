import type { AgentLoopEvent } from "./agent-loop";
import type { MissionObjective, MissionProgress } from "./mission-objective";

export type MissionFailureCause =
  | "dependency"
  | "budget"
  | "checkpoint"
  | "lease"
  | "preview"
  | "no_op"
  | "wrong_target"
  | "dom_ambiguous"
  | "evidence_missing"
  | "rollback"
  | "decomposition"
  | "validation"
  | "routing"
  | "external"
  | "unknown";

export type MissionFailureAttempt = {
  number: number;
  phase: string;
  status: string;
  error?: string;
  reason?: string;
  evidence: string[];
};

export type MissionFailureReport = {
  missionId: string;
  objectiveKey: string | null;
  cause: MissionFailureCause;
  summary: string;
  rawErrors: string[];
  attempts: MissionFailureAttempt[];
  whyNotReached: string;
  nextSteps: string[];
  retryable: boolean;
  evidence: string[];
};

const CAUSES: Array<{ cause: MissionFailureCause; needles: string[] }> = [
  { cause: "lease", needles: ["lease", "verrou", "mission perdu"] },
  { cause: "preview", needles: ["aperçu", "iframe", "shadow", "readiness", "prêt"] },
  { cause: "budget", needles: ["budget", "durée", "timeout"] },
  { cause: "dependency", needles: ["dépendance", "dependency"] },
  { cause: "dom_ambiguous", needles: ["ambigu", "candidat"] },
  { cause: "wrong_target", needles: ["cible", "target"] },
  { cause: "no_op", needles: ["aucune valeur", "diff", "no-op", "noop"] },
  { cause: "evidence_missing", needles: ["preuve", "evidence"] },
  { cause: "rollback", needles: ["rollback", "restaur", "observation"] },
  { cause: "checkpoint", needles: ["checkpoint"] },
  { cause: "decomposition", needles: ["décomposition", "decomposition"] },
  { cause: "validation", needles: ["validation", "valider"] },
  { cause: "routing", needles: ["routage", "mode de conversation"] },
  { cause: "external", needles: ["application", "suppression", "copie"] },
];

const NEXT_STEPS: Record<MissionFailureCause, string[]> = {
  budget: [
    "Découper la demande en modifications plus simples.",
    "Relancer l’objectif avec un périmètre réduit.",
  ],
  dependency: [
    "Vérifier l’objectif dépendant bloqué.",
    "Réessayer la dépendance ou relancer la mission.",
  ],
  checkpoint: [
    "Consulter les preuves attendues.",
    "Réessayer l’objectif si le problème est corrigeable.",
  ],
  lease: [
    "Attendre l’expiration du lease puis réessayer.",
    "Recharger la page si le lease semble orphelin.",
  ],
  preview: [
    "Recharger l’aperçu.",
    "Vérifier que le template courant est compatible avec l’inspection.",
  ],
  no_op: ["Préciser la modification souhaitée.", "Vérifier si le résultat était déjà appliqué."],
  wrong_target: [
    "Préciser l’élément ou la section cible.",
    "Choisir une cible parmi les candidats proposés.",
  ],
  dom_ambiguous: [
    "Choisir l’élément cible parmi les candidats.",
    "Préciser la zone ou le libellé exact.",
  ],
  evidence_missing: [
    "Fournir la preuve demandée.",
    "Valider visuellement le résultat si c’est attendu.",
  ],
  rollback: [
    "Recharger la page pour rétablir la cohérence.",
    "Ouvrir une nouvelle conversation si l’état reste incohérent.",
  ],
  decomposition: ["Reformuler la demande.", "Réessayer la décomposition."],
  validation: ["Corriger le critère non vérifié.", "Relancer la validation."],
  routing: ["Reformuler la demande.", "Réessayer avec une demande plus explicite."],
  external: ["Réessayer l’action externe.", "Recharger la page si le problème persiste."],
  unknown: ["Reformuler la demande.", "Réessayer l’exécution."],
};

function classify(reason: string): MissionFailureCause {
  const normalized = reason.toLowerCase();
  for (const { cause, needles } of CAUSES) {
    if (needles.some((needle) => normalized.includes(needle))) return cause;
  }
  return "unknown";
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter((value) => value.trim() !== ""))];
}

function evidenceLabels(objective: MissionObjective | undefined): string[] {
  return objective?.evidence.map((entry) => `${entry.kind}: ${entry.description}`) ?? [];
}

function attemptsFromTrace(
  trace: AgentLoopEvent[],
  objectiveKey: string | null,
  reason: string,
): MissionFailureAttempt[] {
  const relevant =
    objectiveKey === null ? trace : trace.filter((event) => event.objectiveKey === objectiveKey);
  const groups = new Map<number, AgentLoopEvent[]>();
  for (const event of relevant) {
    const attempt = event.attempt ?? 0;
    groups.set(attempt, [...(groups.get(attempt) ?? []), event]);
  }
  if (groups.size === 0) {
    return [
      {
        number: 1,
        phase: "mission",
        status: "failed",
        error: reason,
        evidence: [],
      },
    ];
  }
  return [...groups.entries()].map(([number, events]) => {
    const errors = events
      .filter((event) => event.status === "error")
      .map((event) => event.detail ?? event.title);
    const last = events[events.length - 1];
    return {
      number,
      phase: last?.phase ?? "unknown",
      status: last?.status ?? "unknown",
      ...(last?.title === undefined ? {} : { reason: last.title }),
      ...(errors.length === 0 ? {} : { error: errors.join(" ; ") }),
      evidence: events
        .filter((event) => event.detail !== undefined)
        .map((event) => event.detail as string)
        .slice(-5),
    };
  });
}

export function buildMissionFailureReport(input: {
  missionId: string;
  progress: MissionProgress;
  objectives: MissionObjective[];
  reason: string;
  status: string;
  trace: AgentLoopEvent[];
}): MissionFailureReport {
  const failed = input.progress.objectives.find(
    (objective) => objective.status === "failed" || objective.status === "blocked",
  );
  const active = input.progress.objectives.find(
    (objective) => objective.id === input.progress.activeObjectiveId,
  );
  const state = failed ?? active;
  const definition = input.objectives.find((objective) => objective.key === state?.key);
  const cause = classify(input.reason);
  const attempts = attemptsFromTrace(input.trace, state?.key ?? null, input.reason);
  const rawErrors = unique([
    input.reason,
    ...(state?.lastError === undefined ? [] : [state.lastError]),
    ...(state?.blockedReason === undefined ? [] : [state.blockedReason]),
    ...attempts.flatMap((attempt) => (attempt.error === undefined ? [] : [attempt.error])),
  ]);
  return {
    missionId: input.missionId,
    objectiveKey: state?.key ?? null,
    cause,
    summary: `Objectif « ${definition?.title ?? state?.key ?? "mission"} » non atteint : ${input.reason}`,
    rawErrors,
    attempts,
    whyNotReached: state?.lastError ?? state?.blockedReason ?? input.reason,
    nextSteps: NEXT_STEPS[cause],
    retryable: cause !== "rollback" && cause !== "external",
    evidence: evidenceLabels(definition),
  };
}

export function buildStandaloneFailureReport(input: {
  cause: MissionFailureCause;
  reason: string;
  missionId?: string;
  objectiveKey?: string | null;
  summary?: string;
}): MissionFailureReport {
  return {
    missionId: input.missionId ?? "session",
    objectiveKey: input.objectiveKey ?? null,
    cause: input.cause,
    summary: input.summary ?? input.reason,
    rawErrors: [input.reason],
    attempts: [
      {
        number: 1,
        phase: input.cause,
        status: "failed",
        error: input.reason,
        evidence: [],
      },
    ],
    whyNotReached: input.reason,
    nextSteps: NEXT_STEPS[input.cause],
    retryable: input.cause !== "rollback",
    evidence: [],
  };
}

export function formatMissionFailureReport(report: MissionFailureReport): string {
  const lines = [
    report.summary,
    "",
    `Cause : ${report.cause}`,
    `Pourquoi : ${report.whyNotReached}`,
  ];
  if (report.rawErrors.length > 0) {
    lines.push(
      "",
      "Erreurs rencontrées :",
      ...report.rawErrors.slice(0, 6).map((error) => `- ${error}`),
    );
  }
  lines.push("", "Prochaines actions :", ...report.nextSteps.map((step) => `- ${step}`));
  return lines.join("\n");
}
