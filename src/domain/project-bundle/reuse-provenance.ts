import { createHash } from "node:crypto";
import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";

export type ProjectReusedResourceProvenance = Readonly<{
  resourceRef: string;
  kind: "model" | "knowledge" | "media";
  alias: string;
  portableRef: string;
  nativeId: string;
  nativeKey: string;
  version: number;
  fingerprint: string;
  intention: "reuse";
}>;

/** Empreinte serveur des faits natifs pertinents pour une réutilisation :
 * identité, définition, retrieval, ownership, portée ACL. Toute modification
 * de ces faits entre la proposition et le commit invalide la réutilisation. */
export function reuseModelFingerprint(model: FicheCollecte): string {
  return createHash("sha256")
    .update(
      canonicalBundleJson({
        id: model.id,
        key: model.key,
        version: model.version,
        label: model.label,
        description: model.description,
        intent: model.intent,
        fields: model.fields,
        statuses: model.statuses,
        renderTemplate: model.renderTemplate,
        instructions: model.instructions,
        ownershipPolicy: model.ownershipPolicy ?? "shared",
        scopeMode: model.scopeMode ?? "global",
        chatLinkIds: model.chatLinkIds ?? [],
        defaultScopeMode: model.defaultScopeMode ?? null,
        defaultChatLinkIds: model.defaultChatLinkIds ?? [],
        retrieval: model.retrieval ?? null,
      }),
    )
    .digest("hex");
}
