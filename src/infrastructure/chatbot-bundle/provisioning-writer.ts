import type { Pool, PoolClient } from "pg";
import { type Actor, organizationOf } from "@/application/actor";
import { ConflictError } from "@/application/errors";
import type { BundleProvisioningWriter } from "@/application/ports/chatbot-bundle-provisioning-writer";
import { materializeChatbot } from "@/application/use-cases/chatbot-bundle/materialize-chatbot";
import type { materializeStructuralDependencies } from "@/application/use-cases/chatbot-bundle/materialize-structural-dependencies";
import { templateParamAssetUrl } from "@/application/use-cases/template-params/manage-template-param-assets";
import { publishTemplateFicheBinding } from "@/application/use-cases/visual-templates/manage-template-fiche-bindings";
import { generateLinkToken, hashLinkToken } from "@/domain/link-token";
import { pgAiProviderModelRepository } from "@/infrastructure/db/ai-model-repository";
import { pgAiProviderRepository } from "@/infrastructure/db/ai-provider-repository";
import { readChatLinkForBundle } from "@/infrastructure/db/chat-link-repository";
import { bundleRecordTargetReader } from "@/infrastructure/db/chatbot-bundle-record-target-reader";
import {
  insertBundleConfigInTransaction,
  insertBundleLinkInTransaction,
} from "@/infrastructure/db/chatbot-provisioning-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { insertFicheInTransaction } from "@/infrastructure/db/fiche-repository";
import { registerFicheResourceInTransaction } from "@/infrastructure/db/fiche-resource-repository";
import { pgTemplateFicheBindingRepository } from "@/infrastructure/db/template-fiche-data-repository";
import { pgTemplateParamAssetRepository } from "@/infrastructure/db/template-param-asset-repository";
import { pgVisualTemplateRepository } from "@/infrastructure/db/visual-template-repository";
import { encryptLinkToken } from "@/lib/link-crypto";

type Prepared = Awaited<ReturnType<typeof materializeStructuralDependencies>>;

/** Called only by the import transaction coordinator with its own PoolClient. */
export async function provisionBundleInTransaction(
  client: PoolClient,
  actor: Actor,
  prepared: Prepared,
  physicalAssets: ReadonlyMap<
    string,
    { key: string; mime: string; sizeBytes: number; sha256: string }
  > = new Map(),
  templateParamAssets: ReadonlyMap<
    string,
    { key: string; mime: string; sizeBytes: number }
  > = new Map(),
) {
  const org = organizationOf(actor);
  const linkId = prepared.mapping.futureLinkId;
  const db: Pick<Pool, "query" | "connect"> = {
    query: client.query.bind(client),
    connect(): never {
      throw new Error("Nested connection forbidden in bundle import");
    },
  };
  const models = pgFicheCollecteRepository(db, { bypassCache: true });
  const templates = pgVisualTemplateRepository(db);
  const fiches = pgTemplateFicheBindingRepository(db);
  let link: Parameters<typeof insertBundleLinkInTransaction>[1]["link"] | undefined;
  let configured = false;
  const modelIds = new Set([...prepared.mapping.models.values()].map((m) => m.id));
  const writer: BundleProvisioningWriter = {
    async createLink(input) {
      if (
        link !== undefined ||
        input.createdBy !== actor.id ||
        input.prospectId !== null ||
        input.type !== "standard"
      )
        throw new ConflictError("Création de chatbot hors périmètre");
      const token = generateLinkToken();
      link = { ...input, tokenHash: hashLinkToken(token), tokenEnc: encryptLinkToken(token) };
      await insertBundleLinkInTransaction(client, { organizationId: org, link }, linkId);
    },
    async createRecord(input) {
      if (
        link === undefined ||
        configured ||
        input.createdBy !== actor.id ||
        input.conversationId !== null ||
        input.prospectId !== null ||
        input.ficheCollecteId == null ||
        !modelIds.has(input.ficheCollecteId) ||
        (input.scopeMode !== "restricted" && input.scopeMode !== "none") ||
        (input.scopeMode === "restricted"
          ? input.chatLinkIds?.length !== 1 || input.chatLinkIds[0] !== linkId
          : (input.chatLinkIds?.length ?? 0) !== 0) ||
        input.draftTemporary ||
        input.configId != null ||
        input.ficheInstanceKey != null ||
        input.conversationFicheInstanceId != null
      )
        throw new ConflictError("Fiche d'importation hors périmètre");
      const record = await insertFicheInTransaction(client, org, input);
      return record.id;
    },
    async createFicheResource(input) {
      if (
        input.storageKey.length === 0 ||
        !Number.isSafeInteger(input.sizeBytes) ||
        input.sizeBytes < 1
      )
        throw new ConflictError("Ressource de fiche hors périmètre");
      await registerFicheResourceInTransaction(
        client,
        org,
        input.storageKey,
        input.mime,
        input.sizeBytes,
      );
    },
    async createTemplateParamAsset(input) {
      const asset = await pgTemplateParamAssetRepository({
        query: client.query.bind(client),
      } as never).create(org, {
        storageKey: input.storageKey,
        mime: input.mime,
        sizeBytes: input.sizeBytes,
        createdBy: actor.id,
      });
      return templateParamAssetUrl(asset.id);
    },
    async createConfig(config) {
      if (link === undefined || configured) throw new ConflictError("Configuration hors périmètre");
      await insertBundleConfigInTransaction(
        client,
        { organizationId: org, link, config, records: [], createdBy: actor.id },
        linkId,
      );
      configured = true;
    },
    async publishBinding(templateId, input) {
      if (
        !configured ||
        input === null ||
        typeof input !== "object" ||
        !("linkId" in input) ||
        input.linkId !== linkId ||
        !("surface" in input) ||
        (input.surface !== "page" && input.surface !== "widget")
      )
        throw new ConflictError("Binding d'importation hors périmètre");
      await publishTemplateFicheBinding(
        {
          templates,
          models,
          fiches,
          links: { findById: (tenant, id) => readChatLinkForBundle(db, tenant, id) },
        },
        actor,
        templateId,
        input,
      );
    },
  };
  return materializeChatbot(
    {
      models,
      templates,
      aiProviders: pgAiProviderRepository(db),
      aiModels: pgAiProviderModelRepository(db),
      recordTargets: bundleRecordTargetReader(db, { lock: true }),
    },
    writer,
    actor,
    prepared,
    physicalAssets,
    templateParamAssets,
  );
}
