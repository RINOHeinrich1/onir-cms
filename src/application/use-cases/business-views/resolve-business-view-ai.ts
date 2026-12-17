import type { AiClient } from "@/application/ports/ai-client";
import type { AiClientFactory } from "@/application/ports/ai-client-factory";

export async function resolveBusinessViewAiClient(
  factory: AiClientFactory,
  organizationId: string,
): Promise<AiClient | null> {
  const target = { organizationId, aiProviderId: null, aiModel: null };
  for (const usage of ["assistant", "extraction"] as const) {
    if (factory.forUsage === undefined) break;
    try {
      const chain = await factory.forUsage(target, usage);
      if (chain[0] !== undefined) return chain[0].client;
    } catch {
      // Repli suivant.
    }
  }
  return factory.optionalTarget(target);
}
