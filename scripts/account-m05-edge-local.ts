// Local fixture: actual imported version, actual assembler/runtime and edge proxy.
// Only mapping and artifact storage are in memory (no domain publication).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Pool } from "pg";
import { assembleStandaloneArtifact } from "../src/application/use-cases/standalone/assemble-artifact";
import {
  buildLinkContext,
  loadTemplateSpec,
} from "../src/application/use-cases/visual-templates/link-template";
import type { StandaloneRuntimeConfig } from "../src/domain/standalone";
import { pgChatLinkRepository } from "../src/infrastructure/db/chat-link-repository";
import { pgChatbotConfigRepository } from "../src/infrastructure/db/chatbot-config-repository";
import { pgVisualTemplateRepository } from "../src/infrastructure/db/visual-template-repository";
import { mediaStorage } from "../src/infrastructure/storage";
import { storageDriver } from "../src/lib/env";
import { createStandaloneEdgeServer } from "../src/standalone/edge-server";

export async function startAccountM05Edge(input: {
  pool: Pool;
  org: string;
  linkId: string;
  token: string;
  apiOrigin: string;
}) {
  assert.equal(storageDriver(), "disk", "M05 exige le stockage disque local jetable");
  const origin = new URL(input.apiOrigin);
  assert(
    origin.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname),
  );
  assert.equal(
    (await input.pool.query("SELECT current_database() AS name")).rows[0].name,
    "onir_account_m05_test",
  );
  const link = await pgChatLinkRepository(input.pool).findById(input.org, input.linkId);
  assert(link);
  const visualTemplates = pgVisualTemplateRepository(input.pool);
  const deps = { visualTemplates, configs: pgChatbotConfigRepository(input.pool) };
  const spec = await loadTemplateSpec(deps, link, "page");
  assert(spec);
  const version = await visualTemplates.findVersion(spec.id, spec.version);
  assert(version);
  const assets = await visualTemplates.listAssets(version.id);
  const templateFiles = await Promise.all(
    assets.map(async (asset) => {
      const file = await mediaStorage().read(asset.storageKey);
      assert(file, "Asset importé absent du stockage partagé");
      return { path: asset.path, contentType: asset.mime || file.contentType, data: file.data };
    }),
  );
  const context = await buildLinkContext(deps, link, spec, {
    phase: "auth",
    messages: [],
    consent: null,
    surface: "page",
  });
  const config: StandaloneRuntimeConfig = {
    version: 1,
    chatApiBaseUrl: "/api/chat",
    token: input.token,
    template: spec,
    context,
    conversationId: null,
    initialMessages: [],
    anonymous: false,
  };
  const buildId = randomUUID();
  const artifactKey = `m05/${buildId}`;
  const artifact = assembleStandaloneArtifact({
    buildId,
    chatLinkId: link.id,
    organizationId: input.org,
    configHash: "sha256:m05-local",
    createdAt: new Date().toISOString(),
    config,
    title: "M05 local",
    templateEntryPath: version.entry,
    templateIntegrity: version.integrity,
    templateFiles,
    runtimeJs: await readFile("dist/standalone-runtime/runtime.js"),
    runtimeCss: await readFile("dist/standalone-runtime/runtime.css"),
  });
  const files = new Map(
    artifact.files.map((file) => [
      `${artifactKey}/${file.path}`,
      { data: Buffer.from(file.data), contentType: file.contentType },
    ]),
  );
  const edge = createStandaloneEdgeServer({
    apiOrigin: input.apiOrigin,
    mappings: {
      findActiveMappingByHostname: async (hostname) =>
        hostname === "127.0.0.1"
          ? {
              hostname,
              chatLinkId: link.id,
              organizationId: input.org,
              buildId,
              artifactKey,
              artifactSha256: "sha256:m05-local",
            }
          : null,
    },
    storage: {
      get: async (key) => files.get(key) ?? null,
      put: async () => {
        throw new Error("Lecture seule");
      },
      remove: async () => {
        throw new Error("Lecture seule");
      },
    },
  });
  await new Promise<void>((resolve, reject) => {
    edge.once("error", reject);
    edge.listen(0, "127.0.0.1", resolve);
  });
  const address = edge.address();
  assert(address && typeof address !== "string");
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        edge.close((err) => (err ? reject(err) : resolve()));
        edge.closeAllConnections();
      }),
  };
}
