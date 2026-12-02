import type { AiClient, AiTokenUsage } from "@/application/ports/ai-client";
import { callStructuredAi } from "@/application/use-cases/chatbots/structured-ai-call";

export type PreviewEvidenceCandidate = {
  path: string;
  tag: string;
  id: string | null;
  text: string;
  attributes: Record<string, string>;
  styles: Record<string, string>;
  parentPath: string | null;
  score: number;
  reasons: string[];
};

export type PreviewEvidenceChoice = {
  candidatePath: string | null;
  reason: string;
  usage?: AiTokenUsage;
};

export async function disambiguatePreviewEvidence(
  client: AiClient,
  input: {
    goal: string;
    candidates: PreviewEvidenceCandidate[];
    signal?: AbortSignal;
    onUsage?: (usage: AiTokenUsage) => void | Promise<void>;
  },
): Promise<PreviewEvidenceChoice> {
  if (input.candidates.length === 0) {
    return { candidatePath: null, reason: "Aucun candidat DOM." };
  }
  let usage: AiTokenUsage | undefined;
  const source = await callStructuredAi(client, {
    system: [
      "Tu choisis le meilleur candidat DOM parmi une liste fournie.",
      "Tu ne produis jamais de sélecteur CSS.",
      "Tu ne dois choisir que parmi les paths fournis.",
      'Réponds uniquement en JSON : {"candidatePath":"...","reason":"..."}',
      "Si aucun candidat ne correspond à l’objectif, candidatePath doit être null.",
    ].join("\n"),
    user: JSON.stringify({
      goal: input.goal,
      candidates: input.candidates.slice(0, 12),
    }).slice(0, 32_000),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
    onUsage: async (entry) => {
      usage =
        usage === undefined
          ? entry
          : {
              promptTokens: usage.promptTokens + entry.promptTokens,
              completionTokens: usage.completionTokens + entry.completionTokens,
              totalTokens: usage.totalTokens + entry.totalTokens,
            };
      await input.onUsage?.(entry);
    },
  });
  const candidatePath =
    typeof source.candidatePath === "string" && source.candidatePath !== ""
      ? source.candidatePath
      : null;
  const selected =
    candidatePath !== null && input.candidates.some((candidate) => candidate.path === candidatePath)
      ? candidatePath
      : null;
  return {
    candidatePath: selected,
    reason: typeof source.reason === "string" ? source.reason.trim() : "",
    ...(usage === undefined ? {} : { usage }),
  };
}
