import { expect, test } from "@playwright/test";
import {
  createChatbotFixture,
  type E2EFixture,
  fetchPublicMessages,
  sendPublicMessage,
  startMockAiServer,
} from "./helpers/adr0067-fixtures";

/**
 * E010 — parcours public inform avec sources génériques unifiées.
 * Le fournisseur factice applique la sélection d'index puis la sélection finale ;
 * aucune boucle d'outil 10/10/10 ni recherche complémentaire n'est attendue.
 */
const enabled =
  process.env.E2E_DATABASE_URL !== undefined && process.env.AI_PROVIDER_KEY !== undefined;

test.skip(!enabled, "E2E_DATABASE_URL et AI_PROVIDER_KEY requis");
test.describe.configure({ mode: "serial" });

let fixture: E2EFixture;
let mock: Awaited<ReturnType<typeof startMockAiServer>>;

type SourceField = { key: string; label: string; type: string; value: unknown };
type ConversationSource = { modelKey: string; label: string; fields: SourceField[] };
type Message = {
  content?: string;
  medias?: unknown[];
  blocks?: Array<{ type?: string }>;
  sources?: ConversationSource[];
  sourceEnrichment?: string;
};

test.beforeAll(async () => {
  mock = await startMockAiServer();
  process.env.E2E_AI_BASE_URL = mock.baseUrl;
  fixture = await createChatbotFixture({ withAi: true });
});

test.afterAll(async () => {
  await fixture?.cleanup();
  await mock?.close();
});

test("restitue une source générique informative sans pagination d'outil", async () => {
  const conversationId = fixture.conversationId;
  expect(conversationId).toBeTruthy();
  if (conversationId === null) return;

  const response = await sendPublicMessage(conversationId, "Montre-moi les fournisseurs");
  const message = response.message as Message | null;
  expect(message).not.toBeNull();
  if (message === null) return;
  expect(String(message.content ?? "").trim()).not.toBe("");
  expect(message.sources?.length ?? 0).toBeGreaterThan(0);
  const source = message.sources?.[0];
  expect(source?.modelKey).toBe("fournisseur");
  const fieldKeys = (source?.fields ?? []).map((field) => field.key);
  expect(fieldKeys).toContain("nom");
  expect(fieldKeys).not.toContain("document");
  expect(response.mediaPending).toBe(false);
});

test("aucune recherche complémentaire ni source pending après la réponse", async () => {
  const conversationId = fixture.conversationId;
  expect(conversationId).toBeTruthy();
  if (conversationId === null) return;

  const response = await sendPublicMessage(
    conversationId,
    "Quels fournisseurs sont à Antananarivo ?",
  );
  const message = response.message as Message | null;
  expect(message).not.toBeNull();
  expect(message?.sourceEnrichment).not.toBe("pending");
  expect(response.mediaPending).toBe(false);
  const history = await fetchPublicMessages(conversationId);
  const serialized = JSON.stringify(history);
  expect(serialized).not.toContain('"sourceEnrichment":"pending"');
  expect(serialized).not.toContain("tool_search_result");
});
