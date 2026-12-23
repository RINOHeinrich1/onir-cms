import { bundleViews } from "./business-view-policy";
import { createHash } from "node:crypto";
import type { Pool } from "pg";
import type { Actor } from "@/application/actor";
import type { AutomationInspectionReaders } from "@/application/use-cases/chatbot-bundle/inspect-webhooks-and-quotas";
import {
  type ArchiveInspectionContext,
  assertPreviewAccess,
  type PreviewInput,
  previewChatbotImport,
} from "@/application/use-cases/chatbot-bundle/preview-import";
import { pgAiProviderModelRepository } from "@/infrastructure/db/ai-model-repository";
import { pgAiProviderRepository } from "@/infrastructure/db/ai-provider-repository";
import { pgChatbotBundleCapacityReader } from "@/infrastructure/db/chatbot-bundle-capacity-reader";
import { bundleRecordTargetReader } from "@/infrastructure/db/chatbot-bundle-record-target-reader";
import { pgConfidentialiteRepository } from "@/infrastructure/db/confidentialite-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgStorageQuotaRepository } from "@/infrastructure/db/storage-quota-repository";
import { pgTemplateFicheBindingRepository } from "@/infrastructure/db/template-fiche-data-repository";
import { pgVisualTemplateRepository } from "@/infrastructure/db/visual-template-repository";
import { sha256BundleAsset } from "./hash-asset";
import { parseBundle } from "./parse-bundle";
import { planPrivateArchiveTemplate } from "./plan-private-template";
import { withBundleReadSnapshot } from "./read-snapshot";

export async function previewChatbotSnapshot(
  pool: Pick<Pool, "connect">,
  actor: Actor,
  input: PreviewInput,
  archive?: ArchiveInspectionContext,
) {
  const org = assertPreviewAccess(actor);
  return withBundleReadSnapshot(pool, org, (db) =>
    previewChatbotImport(bundleInspectionReaders(db), actor, input, Date.now(), archive),
  );
}

/** Fresh transaction-bound readers; callers must not provide a real pool. */
export function bundleInspectionReaders(
  db: Pick<Pool, "query" | "connect">,
): AutomationInspectionReaders {
  const templates = pgVisualTemplateRepository(db);
  return {
    models: pgFicheCollecteRepository(db, { bypassCache: true }),
    templates,
    planArchiveTemplateFromBytes: (org, dependency, bytes, reserved) =>
      planPrivateArchiveTemplate(templates, org, dependency, bytes, reserved),
    privacy: pgConfidentialiteRepository(db),
    aiProviders: pgAiProviderRepository(db),
    aiModels: pgAiProviderModelRepository(db),
    businessViews: bundleViews(db),
    bindings: pgTemplateFicheBindingRepository(db),
    recordTargets: bundleRecordTargetReader(db),
    chatbotCapacity: pgChatbotBundleCapacityReader(db),
    storageQuota: pgStorageQuotaRepository(db),
    parse: parseBundle,
    sha256: (text) => createHash("sha256").update(text, "utf8").digest("hex"),
    sha256Bytes: sha256BundleAsset,
    customFileExtensions: process.env.ONIR_CUSTOM_FILE_EXTENSIONS ?? "",
  };
}
