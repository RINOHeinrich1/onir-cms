import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import type { AiTokenUsage } from "@/application/ports/ai-client";
import type { AiClientFactory } from "@/application/ports/ai-client-factory";
import { callStructuredAi } from "@/application/use-cases/chatbots/structured-ai-call";
import type { TemplateAnalysisContext } from "../template-analysis-context";
import { type MissionDecomposition, validateMissionDecomposition } from "./mission-objective";

export type DecomposeMissionInput = {
  goal: string;
  constraints: string[];
  analysisContext?: TemplateAnalysisContext;
  observation?: unknown;
  history?: unknown;
  memory?: unknown;
  signal?: AbortSignal;
  onUsage?: (usage: AiTokenUsage) => void | Promise<void>;
};

export type DecomposeMissionDependencies = {
  aiFactory: AiClientFactory;
};

const SYSTEM = [
  "Tu es le décomposeur de missions de l’assistant d’édition d’interface ONIR-CMS.",
  "Tu transformes une mission globale en objectifs intermédiaires observables.",
  "La décomposition est sémantique et t’appartient : le core ne jugera pas si elle est ‘bonne’.",
  "Un objectif décrit un résultat attendu, jamais une suite d’opérations DSL.",
  "Dans le modèle actuel : un objectif est exécuté par un plan atomique ; un échec de plan est rollbacké et ne produit pas d’objectif partiel.",
  "N’utilise jamais le statut partial.",
  "Chaque objectif doit avoir un key kebab-case, un title, un goal, au moins un acceptanceCriterion, au moins une evidence attendue et éventuellement des dependencies.",
  "Le champ evidence est un tableau d’objets { kind, description }, jamais un tableau de chaînes.",
  "Les seules valeurs autorisées pour evidence[].kind sont exactement : state, render, reference, user, manual.",
  "state = hash ou valeurs de configuration observables ; render = rendu visuel ; reference = existence/résolution d’un élément référencé ; user = validation utilisateur ; manual = contrôle manuel.",
  "Pour une vérification de collection, de page, de bloc, de placement ou d’action, utilise state ou reference. N’utilise jamais collection, collection_entry, placement ou un autre mot comme kind.",
  "Tu dois t’appuyer sur les capacités réelles du Template : paramètres, collections, actions, règles d’insertion et skills fournis.",
  "Ne propose jamais un objectif qui exige une capacité absente du contexte.",
  "Les clés et dépendances portent uniquement sur les objectifs de la décomposition ; n’invente pas d’ID technique.",
  "Les budgets locaux sont optionnels et strictement positifs.",
  "Retourne uniquement un JSON conforme à MissionDecomposition, sans texte autour.",
].join("\n");

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

export async function decomposeMission(
  deps: DecomposeMissionDependencies,
  actor: Actor,
  input: DecomposeMissionInput,
): Promise<MissionDecomposition> {
  assertCan(actor, "links:update");
  assertCan(actor, "ai:read");
  const organizationId = organizationOf(actor);
  const target = { organizationId, aiProviderId: null, aiModel: null };
  const resolved =
    deps.aiFactory.resolveForUsage !== undefined
      ? await deps.aiFactory.resolveForUsage(target, "assistant")
      : await deps.aiFactory.resolve(target);
  const resolvedTarget =
    resolved.providerId === null
      ? target
      : {
          organizationId,
          aiProviderId: resolved.providerId,
          aiModel: resolved.model,
          aiClusterId: resolved.clusterId ?? null,
        };
  const client = await deps.aiFactory.forTarget(resolvedTarget, "assistant");
  const context = {
    goal: input.goal,
    constraints: input.constraints,
    analysisContext: input.analysisContext,
    observation: input.observation,
    history: input.history,
    memory: input.memory,
    contract: {
      maxObjectives: 8,
      oneObjective: "one atomic plan",
      partialAllowed: false,
      required: ["key", "title", "goal", "acceptanceCriteria", "evidence"],
      evidenceKinds: ["state", "render", "reference", "user", "manual"],
    },
  };
  const normalize = (raw: unknown): unknown =>
    raw !== null && typeof raw === "object" && !Array.isArray(raw)
      ? {
          ...(raw as Record<string, unknown>),
          schemaVersion: (raw as Record<string, unknown>).schemaVersion ?? 1,
          reason:
            typeof (raw as Record<string, unknown>).reason === "string" &&
            (raw as Record<string, unknown>).reason !== ""
              ? (raw as Record<string, unknown>).reason
              : "Décomposition générée par l’agent.",
        }
      : raw;
  const experiences: Array<{ attempt: number; avoid: string[] }> = [];
  let candidate: unknown = null;
  let lastErrors: Array<{ path: string; message: string }> = [];
  for (let attempt = 0; attempt <= 3; attempt += 1) {
    const user =
      attempt === 0
        ? truncate(JSON.stringify(context), 80_000)
        : truncate(
            JSON.stringify({
              repair: {
                attempt,
                instruction:
                  "Corrige uniquement le JSON précédent. Conserve les objectifs valides, complète les champs manquants et respecte les expériences ci-dessous.",
                previousCandidate: truncate(JSON.stringify(candidate), 24_000),
                previousErrors: lastErrors,
                experiences,
                requiredEvidenceKinds: ["state", "render", "reference", "user", "manual"],
                evidenceShape: [{ kind: "state", description: "..." }],
              },
              mission: context,
            }),
            110_000,
          );
    const raw = await callStructuredAi(client, {
      system: SYSTEM,
      user,
      ...(input.onUsage === undefined ? {} : { onUsage: input.onUsage }),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    candidate = normalize(raw);
    const validated = validateMissionDecomposition(candidate);
    if (validated.ok) return validated.value;
    lastErrors = validated.errors;
    const avoid = [...new Set(validated.errors.map((error) => `${error.path} — ${error.message}`))];
    experiences.push({ attempt: attempt + 1, avoid });
    if (attempt === 3) {
      throw new ValidationError(
        `Décomposition invalide après ${attempt + 1} tentatives : ${avoid.join(" ; ")}`,
      );
    }
  }
  throw new ValidationError("Décomposition impossible");
}
