import type { Pool } from "pg";
import { dispatchFicheEvents } from "@/application/use-cases/webhooks/dispatch-fiche-events";
import { processWebhookDelivery } from "@/application/use-cases/webhooks/process-webhook-delivery";
import type { WebhookExecutionDependencies } from "@/application/use-cases/webhooks/trigger-webhook";
import { pgAppUserRepository } from "@/infrastructure/db/app-user-repository";
import { pgAttachmentRepository } from "@/infrastructure/db/attachment-repository";
import { pgChatbotConfigRepository } from "@/infrastructure/db/chatbot-config-repository";
import { pgFicheEventRepository } from "@/infrastructure/db/fiche-event-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { getPool } from "@/infrastructure/db/pool";
import { pgWebhookDeliveryRepository } from "@/infrastructure/db/webhook-delivery-repository";
import { pgWebhookEndpointRepository } from "@/infrastructure/db/webhook-endpoint-repository";
import { runProjectArchiveRecoveryWorkerOnce } from "@/infrastructure/project-bundle/project-final-plan-recovery-worker";
import { attachmentStorage } from "@/infrastructure/storage/attachments";
import { httpWebhookSender } from "@/infrastructure/webhooks/http-sender";
import { webhookWorkerEnabled } from "@/lib/env";

const POLL_MS = 3000;
const CONCURRENCY = 2;

let started = false;
let running = false;
let lastPurge = 0;

function dependencies(pool: Pool = getPool()): WebhookExecutionDependencies {
  return {
    endpoints: pgWebhookEndpointRepository(pool),
    deliveries: pgWebhookDeliveryRepository(pool),
    events: pgFicheEventRepository(pool),
    configs: pgChatbotConfigRepository(pool),
    fiches: pgFicheRepository(pool),
    appUsers: pgAppUserRepository(pool),
    attachments: pgAttachmentRepository(pool),
    storage: attachmentStorage(),
    sender: httpWebhookSender(),
  };
}

async function tick(pool?: Pool): Promise<void> {
  if (running) return;
  running = true;
  try {
    const activePool = pool ?? getPool();
    // Shared application background worker also drains bounded physical
    // project-archive recovery. It is periodic, fenced and multi-node safe.
    await runProjectArchiveRecoveryWorkerOnce(activePool).catch(() => undefined);
    const deps = dependencies(activePool);
    if (Date.now() - lastPurge > 24 * 60 * 60 * 1000) {
      lastPurge = Date.now();
      await deps.deliveries.purgeOlderThan(30).catch(() => undefined);
    }
    await dispatchFicheEvents(deps, 50).catch(() => undefined);
    for (let index = 0; index < CONCURRENCY; index += 1) {
      const delivery = await deps.deliveries.claimNext();
      if (delivery === null) break;
      await processWebhookDelivery(deps, delivery);
    }
  } catch (error) {
    process.stderr.write(`[webhooks] worker : ${String(error)}\n`);
  } finally {
    running = false;
  }
}

/** Démarre le worker in-process (idempotent, désactivable en test). */
export function startWebhookWorker(): void {
  if (started || !webhookWorkerEnabled()) return;
  started = true;
  const timer = setInterval(() => {
    void tick();
  }, POLL_MS);
  timer.unref();
  void tick();
}

/** Exécute un tick unique (tests / diagnostic). */
export async function runWebhookWorkerOnce(pool?: Pool): Promise<void> {
  await tick(pool);
}
