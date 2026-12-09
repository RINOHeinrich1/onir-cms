import { type APIRequestContext, expect, test } from "@playwright/test";
import {
  createChatbotFixture,
  type E2EFixture,
  legacyLinkPayload,
  linkPayload,
} from "./helpers/adr0067-fixtures";

/**
 * E009 — les écritures legacy non converties sont refusées ; les politiques
 * unifiées sont acceptées et un refus ne modifie pas le snapshot courant.
 */
const enabled = process.env.E2E_DATABASE_URL !== undefined;

test.skip(!enabled, "E2E_DATABASE_URL non fourni (base jetable requise)");
test.describe.configure({ mode: "serial" });

let fixture: E2EFixture;

test.beforeAll(async () => {
  fixture = await createChatbotFixture();
});

test.afterAll(async () => {
  await fixture?.cleanup();
});

async function login(request: APIRequestContext): Promise<void> {
  const response = await request.post("/api/auth/login", {
    data: { email: fixture.adminEmail, password: fixture.adminPassword },
  });
  expect(response.ok()).toBeTruthy();
}

test("refuse les configurations legacy à la création", async ({ request }) => {
  await login(request);
  for (const searchTool of [
    { statusMode: "internal_filter" },
    { statusMode: "all" },
    { ficheTypes: [] },
  ]) {
    const response = await request.post("/api/links", {
      data: legacyLinkPayload(`Legacy ${JSON.stringify(searchTool)}`, searchTool),
    });
    expect(response.status()).toBe(400);
    const body = (await response.json()) as { error?: string };
    expect(body.error ?? "").toMatch(/dataSources\.models|conversion|mission|sources/i);
  }
});

test("refuse une modification legacy et conserve le snapshot courant", async ({ request }) => {
  await login(request);
  const before = await request.get(`/api/links/${fixture.linkId}/config`);
  const beforeJson = (await before.json()) as { config: { informationSources: unknown } };

  const response = await request.patch(`/api/links/${fixture.linkId}`, {
    data: { config: legacyLinkPayload("Invalide", { statusMode: "all" }).config },
  });
  expect(response.status()).toBe(400);

  const after = await request.get(`/api/links/${fixture.linkId}/config`);
  const afterJson = (await after.json()) as { config: { informationSources: unknown } };
  expect(afterJson.config.informationSources).toEqual(beforeJson.config.informationSources);
});

test("accepte une politique unifiée explicite", async ({ request }) => {
  await login(request);
  const response = await request.post("/api/links", {
    data: linkPayload("Public unifié valide"),
  });
  expect(response.status()).toBe(201);
});
