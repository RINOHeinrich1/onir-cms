import type { AiTokenUsage } from "@/application/ports/ai-client";

export function addTokenUsage(total: AiTokenUsage, usage: AiTokenUsage): AiTokenUsage {
  return {
    promptTokens: total.promptTokens + usage.promptTokens,
    completionTokens: total.completionTokens + usage.completionTokens,
    totalTokens: total.totalTokens + usage.totalTokens,
  };
}

export function emptyTokenUsage(): AiTokenUsage {
  return { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
}
