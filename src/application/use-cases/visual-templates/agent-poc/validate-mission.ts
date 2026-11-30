import { validateTemplateEditReferences } from "@/domain/template-edit-references";
import {
  type TemplateEditorManifest,
  validateTemplateEditorCollectionValues,
  validateTemplateEditorStructureValues,
} from "@/domain/template-editor";
import {
  type TemplateParamSchema,
  type TemplateParamValues,
  validateTemplateParamValues,
} from "@/domain/template-params";
import type { MissionObjective, MissionObjectiveState, MissionProgress } from "./mission-objective";

export type MissionValidationStatus =
  | "validated"
  | "accepted_with_gaps"
  | "blocked"
  | "failed"
  | "not_verified"
  | "inconsistent";

export type MissionValidationCriterion = {
  id: string;
  label: string;
  status: "passed" | "failed" | "not_verified";
  detail?: string | undefined;
  objectiveKey?: string | undefined;
};

export type MissionCorrectionProposal = {
  title: string;
  goal: string;
  reason: string;
  acceptanceCriteria: string[];
  evidence: Array<{
    kind: "state" | "render" | "reference" | "user" | "manual";
    description: string;
  }>;
  dependsOn?: string[] | undefined;
};

export type MissionValidationReport = {
  status: MissionValidationStatus;
  progress: MissionProgress;
  criteria: MissionValidationCriterion[];
  gaps: string[];
  limitations: string[];
  corrections: MissionCorrectionProposal[];
  revisionId: string | null;
  stateHash: string | null;
  checkedAt: string;
};

export type ValidateMissionInput = {
  missionId: string;
  goal: string;
  progress: MissionProgress;
  objectives: MissionObjective[];
  values: TemplateParamValues;
  editor: TemplateEditorManifest;
  schema: TemplateParamSchema[];
  revisionId?: string;
  stateHash?: string;
  inconsistent?: boolean;
  verificationAvailable?: boolean;
};

function objectiveState(progress: MissionProgress, key: string): MissionObjectiveState | undefined {
  return progress.objectives.find((objective) => objective.key === key);
}

function correctionFor(objective: MissionObjective, reason: string): MissionCorrectionProposal {
  return {
    title: `Corriger : ${objective.title}`,
    goal: `Reprendre l’objectif « ${objective.title} » après l’écart constaté.`,
    reason,
    acceptanceCriteria: [...objective.acceptanceCriteria],
    evidence: [...objective.evidence],
    dependsOn: objective.dependencies,
  };
}

/**
 * Couche de validation uniquement.
 * Ne mute jamais l’état et ne déclenche jamais de correction.
 */
export function validateMission(input: ValidateMissionInput): MissionValidationReport {
  const criteria: MissionValidationCriterion[] = [];
  const gaps: string[] = [];
  const corrections: MissionCorrectionProposal[] = [];
  const limitations: string[] = [];

  const add = (criterion: MissionValidationCriterion): void => {
    criteria.push(criterion);
  };

  if (input.inconsistent === true) {
    add({
      id: "transaction",
      label: "Cohérence transactionnelle",
      status: "failed",
      detail: "État incohérent : aucune validation possible.",
    });
    return report("inconsistent", input, criteria, gaps, limitations, corrections);
  }

  if (input.progress.goal !== input.goal) {
    add({
      id: "goal",
      label: "Objectif global",
      status: "failed",
      detail: "L’objectif de progression ne correspond pas à la mission.",
    });
  } else {
    add({ id: "goal", label: "Objectif global", status: "passed" });
  }

  for (const objective of input.objectives) {
    const state = objectiveState(input.progress, objective.key);
    if (state === undefined) {
      gaps.push(`Objectif sans état : ${objective.key}`);
      corrections.push(correctionFor(objective, "L’objectif n’a pas d’état de progression."));
      add({
        id: `objective:${objective.key}`,
        label: objective.title,
        status: "not_verified",
        detail: "Aucun état de progression.",
        objectiveKey: objective.key,
      });
      continue;
    }

    if (state.status === "superseded") {
      gaps.push(`Objectif remplacé : ${objective.key}`);
      continue;
    }

    if (state.status === "pending" || state.status === "running") {
      add({
        id: `objective:${objective.key}`,
        label: objective.title,
        status: "not_verified",
        detail: `Objectif encore ${state.status}.`,
        objectiveKey: objective.key,
      });
      continue;
    }

    if (state.status === "blocked" || state.status === "failed") {
      gaps.push(`${objective.title} : ${state.lastError ?? state.blockedReason ?? state.status}`);
      corrections.push(correctionFor(objective, state.lastError ?? "Objectif non satisfait."));
      add({
        id: `objective:${objective.key}`,
        label: objective.title,
        status: "failed",
        detail: state.lastError ?? state.blockedReason ?? state.status,
        objectiveKey: objective.key,
      });
      continue;
    }

    if (state.status === "accepted_with_gaps") {
      if (state.acceptedBy === undefined || state.acceptanceReason === undefined) {
        add({
          id: `objective:${objective.key}`,
          label: objective.title,
          status: "not_verified",
          detail: "Acceptation avec écarts non tracée.",
          objectiveKey: objective.key,
        });
      } else {
        gaps.push(`${objective.title} : ${state.acceptanceReason}`);
        add({
          id: `objective:${objective.key}`,
          label: objective.title,
          status: "passed",
          detail: "Accepté avec écarts.",
          objectiveKey: objective.key,
        });
      }
      continue;
    }

    const evidenceCount = state.evidence?.length ?? 0;
    if (state.revisionId === undefined || state.stateHash === undefined || evidenceCount === 0) {
      add({
        id: `objective:${objective.key}`,
        label: objective.title,
        status: "not_verified",
        detail: "Preuve incomplète : révision, hash ou evidence manquant.",
        objectiveKey: objective.key,
      });
      corrections.push(correctionFor(objective, "Preuve de satisfaction incomplète."));
      continue;
    }

    add({
      id: `objective:${objective.key}`,
      label: objective.title,
      status: "passed",
      detail: `révision ${state.revisionId}`,
      objectiveKey: objective.key,
    });
  }

  const referenceErrors = validateTemplateEditReferences(input.editor, input.values);
  add({
    id: "references",
    label: "Références",
    status: referenceErrors.length === 0 ? "passed" : "failed",
    ...(referenceErrors.length === 0
      ? {}
      : { detail: referenceErrors.map((error) => error.field).join(", ") }),
  });
  if (referenceErrors.length > 0) {
    corrections.push({
      title: "Corriger les références",
      goal: "Rétablir les références invalides de l’interface.",
      reason: "Des références pointent vers des cibles inexistantes.",
      acceptanceCriteria: ["Toutes les références pointent vers une cible existante."],
      evidence: [{ kind: "reference", description: "Validation référentielle." }],
    });
  }

  const collectionErrors = validateTemplateEditorCollectionValues(input.editor, input.values);
  add({
    id: "collections",
    label: "Collections",
    status: collectionErrors.length === 0 ? "passed" : "failed",
    ...(collectionErrors.length === 0 ? {} : { detail: collectionErrors[0]?.message }),
  });

  const structureErrors = validateTemplateEditorStructureValues(input.editor, input.values);
  add({
    id: "structure",
    label: "Structure",
    status: structureErrors.length === 0 ? "passed" : "failed",
    ...(structureErrors.length === 0 ? {} : { detail: structureErrors[0]?.message }),
  });

  const paramErrors = validateTemplateParamValues(input.schema, input.values);
  add({
    id: "params",
    label: "Schéma des paramètres",
    status: paramErrors.length === 0 ? "passed" : "failed",
    ...(paramErrors.length === 0 ? {} : { detail: paramErrors[0]?.message }),
  });

  if (input.verificationAvailable === false) {
    limitations.push("La vérification visuelle finale n’est pas disponible.");
    add({
      id: "visual",
      label: "Vérification visuelle",
      status: "not_verified",
      detail: "Contrôle visuel indisponible.",
    });
  }

  const failed = criteria.some((criterion) => criterion.status === "failed");
  const notVerified = criteria.some((criterion) => criterion.status === "not_verified");
  const blocked = input.progress.objectives.some((objective) => objective.status === "blocked");
  const acceptedGaps = input.progress.objectives.some(
    (objective) => objective.status === "accepted_with_gaps",
  );

  const status: MissionValidationStatus = blocked
    ? "blocked"
    : failed
      ? "failed"
      : notVerified
        ? "not_verified"
        : acceptedGaps
          ? "accepted_with_gaps"
          : "validated";

  return report(status, input, criteria, gaps, limitations, corrections);
}

function report(
  status: MissionValidationStatus,
  input: ValidateMissionInput,
  criteria: MissionValidationCriterion[],
  gaps: string[],
  limitations: string[],
  corrections: MissionCorrectionProposal[],
): MissionValidationReport {
  return {
    status,
    progress: input.progress,
    criteria,
    gaps,
    limitations,
    corrections,
    revisionId: input.revisionId ?? null,
    stateHash: input.stateHash ?? null,
    checkedAt: new Date().toISOString(),
  };
}
