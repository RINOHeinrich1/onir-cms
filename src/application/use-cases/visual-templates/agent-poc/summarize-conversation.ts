import type { AiClient, AiTokenUsage } from "@/application/ports/ai-client";
import { callStructuredAi } from "@/application/use-cases/chatbots/structured-ai-call";
import type { ConversationContextSummary } from "./conversation-summary";

export async function summarizeConversation(
  client: AiClient,
  input: {
    messages: unknown[];
    previousSummary: ConversationContextSummary | null;
    signal?: AbortSignal;
    onUsage?: (usage: AiTokenUsage) => void | Promise<void>;
  },
): Promise<ConversationContextSummary> {
  const source = await callStructuredAi(client, {
    system: [
      "Tu compresses un historique conversationnel pour un agent d’édition.",
      "Conserve les faits utiles, les demandes ordonnées, les décisions, les erreurs à éviter, le fait/à faire et la dernière demande.",
      "Ne fabrique aucune décision ni erreur.",
      'Réponds en JSON : {"userRequests":[{"order":1,"text":"...","status":"done|failed|partial|pending"}],"completed":[],"notCompleted":[],"errorsToAvoid":[{"error":"","why":"","howToAvoid":""}],"decisions":[],"constraints":[],"importantRefs":[],"lastRequest":"","text":"..."}',
    ].join("\n"),
    user: JSON.stringify({
      previousSummary: input.previousSummary,
      messages: input.messages,
    }).slice(0, 120_000),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
    ...(input.onUsage === undefined ? {} : { onUsage: input.onUsage }),
  });
  const requests = Array.isArray(source.userRequests)
    ? source.userRequests
        .filter(
          (entry): entry is Record<string, unknown> =>
            entry !== null && typeof entry === "object" && !Array.isArray(entry),
        )
        .map((entry, index): ConversationContextSummary["userRequests"][number] => {
          const status: ConversationContextSummary["userRequests"][number]["status"] =
            entry.status === "done" ||
            entry.status === "failed" ||
            entry.status === "partial" ||
            entry.status === "pending"
              ? entry.status
              : "pending";
          return {
            order: typeof entry.order === "number" ? entry.order : index + 1,
            text: typeof entry.text === "string" ? entry.text : "",
            status,
          };
        })
    : [];
  return {
    version: 1,
    thresholdTokens: 200_000,
    summarizedUntil: new Date().toISOString(),
    userRequests: requests,
    completed: Array.isArray(source.completed)
      ? source.completed.filter((entry): entry is string => typeof entry === "string")
      : [],
    notCompleted: Array.isArray(source.notCompleted)
      ? source.notCompleted.filter((entry): entry is string => typeof entry === "string")
      : [],
    errorsToAvoid: Array.isArray(source.errorsToAvoid)
      ? source.errorsToAvoid
          .filter(
            (entry): entry is Record<string, unknown> =>
              entry !== null && typeof entry === "object" && !Array.isArray(entry),
          )
          .map((entry) => ({
            error: typeof entry.error === "string" ? entry.error : "",
            why: typeof entry.why === "string" ? entry.why : "",
            howToAvoid: typeof entry.howToAvoid === "string" ? entry.howToAvoid : "",
          }))
      : [],
    decisions: Array.isArray(source.decisions)
      ? source.decisions.filter((entry): entry is string => typeof entry === "string")
      : [],
    constraints: Array.isArray(source.constraints)
      ? source.constraints.filter((entry): entry is string => typeof entry === "string")
      : [],
    importantRefs: Array.isArray(source.importantRefs)
      ? source.importantRefs.filter((entry): entry is string => typeof entry === "string")
      : [],
    lastRequest: typeof source.lastRequest === "string" ? source.lastRequest : null,
    text: typeof source.text === "string" ? source.text : "",
    updatedAt: new Date().toISOString(),
  };
}
