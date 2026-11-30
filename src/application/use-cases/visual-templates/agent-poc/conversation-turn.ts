import { type Actor, assertCan, organizationOf } from "@/application/actor";
import type { AiClientFactory } from "@/application/ports/ai-client-factory";
import { callStructuredAi } from "@/application/use-cases/chatbots/structured-ai-call";
import type { AgentAttempt } from "./agent-attempt";
import type { AgentInteractionRequest } from "./agent-interaction";

export type TurnMode = "answer" | "analyze" | "execute";

export type TurnDecision = {
  mode: TurnMode;
  reason: string;
  clarification?:
    | {
        question: string;
        options: Array<{ id: string; label: string }>;
        allowFreeText: boolean;
      }
    | undefined;
  execute?:
    | {
        kind: "new_mission" | "resume_mission" | "mission_control" | "interaction_response";
        instruction?: string;
      }
    | undefined;
};

export type ConversationTurnContext = {
  request: string;
  history?: unknown;
  missionStatus?: string;
  pendingInteraction?: unknown;
  lastAttempt?: unknown;
  observation?: unknown;
  memory?: unknown;
};

export type ConversationTurnDependencies = { aiFactory: AiClientFactory };

const SYSTEM = [
  "Tu es le routeur conversationnel de l’assistant d’édition ONIR-CMS.",
  "Tu choisis UNIQUEMENT un mode : answer, analyze ou execute.",
  "answer : message social, politesse, remerciement, réponse conversationnelle sans analyse métier et sans action.",
  "analyze : question, diagnostic, explication, demande d’information ; lecture seule, aucune mutation.",
  "execute : demande d’action, correction, validation, annulation, reprise de mission ou réponse à une interaction.",
  "Ne te base pas sur des mots-clés : interprète le sens avec le contexte.",
  "Si le message est ambigu, choisis answer avec clarification.",
  "Retourne uniquement un JSON TurnDecision.",
].join("\n");

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

export async function classifyConversationTurn(
  deps: ConversationTurnDependencies,
  actor: Actor,
  input: ConversationTurnContext,
): Promise<TurnDecision> {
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
  const raw = await callStructuredAi(client, {
    system: SYSTEM,
    user: truncate(JSON.stringify(input), 24_000),
  });
  const mode = raw.mode;
  if (mode !== "answer" && mode !== "analyze" && mode !== "execute") {
    return {
      mode: "answer",
      reason: "Mode invalide : réponse prudente sans mutation.",
      clarification: {
        question: "Pouvez-vous préciser si vous souhaitez une réponse ou une modification ?",
        options: [
          { id: "answer", label: "Une réponse" },
          { id: "execute", label: "Une modification" },
        ],
        allowFreeText: true,
      },
    };
  }
  return {
    mode,
    reason: typeof raw.reason === "string" ? raw.reason : "Décision du routeur.",
    ...(raw.clarification === undefined
      ? {}
      : { clarification: raw.clarification as TurnDecision["clarification"] }),
    ...(raw.execute === undefined ? {} : { execute: raw.execute as TurnDecision["execute"] }),
  };
}

export async function answerConversationTurn(
  deps: ConversationTurnDependencies,
  actor: Actor,
  input: ConversationTurnContext & { mode: "answer" | "analyze" },
): Promise<string> {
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
  const system = [
    "Tu es l’assistant conversationnel d’ONIR-CMS.",
    input.mode === "analyze"
      ? "Tu réponds à une question ou un diagnostic en lecture seule. Tu peux expliquer les échecs et proposer une correction, mais tu n’exécutes rien."
      : "Tu réponds brièvement à un message social ou de politesse. Tu n’exécutes rien.",
    "Réponds en français, sans jargon technique inutile.",
    "Ne prétends jamais avoir modifié l’interface.",
  ].join("\n");
  const message = await client.complete({
    system,
    messages: [{ role: "user", content: truncate(JSON.stringify(input), 24_000) }],
    maxTokens: 900,
    usageOperation: "agent_conversation_turn",
    reasoning: "disabled",
  });
  return truncate(message.trim(), 2_500);
}
