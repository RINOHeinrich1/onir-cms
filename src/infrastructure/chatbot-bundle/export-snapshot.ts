import type { Pool } from "pg";
import type { Actor } from "@/application/actor";
import { NotFoundError, ValidationError } from "@/application/errors";
import type { MediaStorage } from "@/application/ports/media-storage";
import {
  assertChatbotExportAccess,
  exportChatbot,
  parseExportOptions,
} from "@/application/use-cases/chatbot-bundle/export-chatbot";
import { pgAiProviderModelRepository } from "@/infrastructure/db/ai-model-repository";
import { pgAiProviderRepository } from "@/infrastructure/db/ai-provider-repository";
import { readChatLinkForBundle } from "@/infrastructure/db/chat-link-repository";
import { pgChatbotConfigRepository } from "@/infrastructure/db/chatbot-config-repository";
import { pgConfidentialiteRepository } from "@/infrastructure/db/confidentialite-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { bundleRecordReader } from "@/infrastructure/db/fiche-repository";
import { pgFicheResourceRepository } from "@/infrastructure/db/fiche-resource-repository";
import { pgTemplateFicheBindingRepository } from "@/infrastructure/db/template-fiche-data-repository";
import { pgVisualTemplateRepository } from "@/infrastructure/db/visual-template-repository";
import { pgWebhookEndpointRepository } from "@/infrastructure/db/webhook-endpoint-repository";
import { createArchiveCapture } from "./archive-transport";
import { bundleViews } from "./business-view-policy";
import { parseBundle } from "./parse-bundle";
import { presentationAssetReader } from "./read-presentation-asset";
import { recordAssetReader } from "./read-record-asset";
import { withBundleReadSnapshot } from "./read-snapshot";
import { templatePackageReader } from "./read-template-package";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Internal read boundary. No HTTP exposure: the caller still needs fresh
 * authorization, dependency revalidation and an audit before delivery (D2B).
 * PostgreSQL is snapshotted; the object store is not transactional. */
export async function exportChatbotSnapshot(
  pool: Pick<Pool, "connect">,
  actor: Actor,
  linkId: string,
  input: unknown,
  storageFor: (organizationId: string) => Pick<MediaStorage, "read">,
  transport: "json" | "archive" = "json",
) {
  const options = parseExportOptions(input);
  const org = assertChatbotExportAccess(actor, options);
  if (!UUID.test(linkId)) throw new NotFoundError("Chatbot introuvable");
  return withBundleReadSnapshot(pool, org, async (db) => {
    const link = await readChatLinkForBundle(db, org, linkId.toLowerCase());
    if (link === null || link.organizationId !== org)
      throw new NotFoundError("Chatbot introuvable");
    const config = await pgChatbotConfigRepository(db, { bypassCache: true }).currentForLink(
      org,
      link.id,
    );
    if (config === null || config.id !== link.currentConfigId)
      throw new ValidationError("Configuration courante absente ou incohérente");
    const storage =
      options.includeAssets || options.includeRecordAssets || options.includeTemplatePackages
        ? storageFor(org)
        : null;
    const effectiveTransport = transport === "json" ? options.transport : transport;
    const capture = effectiveTransport === "archive" ? createArchiveCapture() : undefined;
    const templates = pgVisualTemplateRepository(db);
    const result = await exportChatbot(
      {
        templates,
        privacy: pgConfidentialiteRepository(db),
        aiProviders: pgAiProviderRepository(db),
        aiModels: pgAiProviderModelRepository(db),
        webhooks: pgWebhookEndpointRepository(db),
        businessViews: bundleViews(db),
        fiches: pgTemplateFicheBindingRepository(db),
        models: pgFicheCollecteRepository(db, { bypassCache: true }),
        ...(options.includeRecords ? { records: bundleRecordReader(db) } : {}),
        ...(options.includeTemplatePackages && storage !== null && capture !== undefined
          ? { templatePackages: templatePackageReader(templates, storage, capture.capture) }
          : {}),
        ...(options.includeAssets && storage !== null
          ? { presentationAssets: presentationAssetReader(db, storage, capture?.capture) }
          : {}),
        ...(options.includeRecordAssets && storage !== null
          ? {
              recordAssets: recordAssetReader(
                { registry: pgFicheResourceRepository(db), storage },
                capture?.capture,
              ),
            }
          : {}),
      },
      actor,
      link,
      config,
      { ...options, acknowledgeSensitiveContent: true },
      parseBundle,
    );
    return capture === undefined ? result : { ...result, ...capture.assemble(result.text) };
  });
}
