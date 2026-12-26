import { expect, type Page, test } from "@playwright/test";

/**
 * Recette ciblée M01. Utiliser uniquement des comptes et une application de test
 * (2FA non obligatoire pour ce lot), avec une conversation Alice et un marqueur
 * synthétique déjà visible. Aucun appel de fournisseur IA requis.
 */
const enabled = process.env.ONIR_ACCOUNT_M01 === "1";
function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Variable M01 manquante : ${name}`);
  return value;
}
const fixture = enabled
  ? {
      base: required("E2E_BASE_URL").replace(/\/$/, ""),
      node1: required("ONIR_ACCOUNT_NODE1").replace(/\/$/, ""),
      node2: required("ONIR_ACCOUNT_NODE2").replace(/\/$/, ""),
      token: required("ONIR_ACCOUNT_TOKEN"),
      alice: {
        email: required("ONIR_ACCOUNT_ALICE_EMAIL"),
        password: required("ONIR_ACCOUNT_ALICE_PASSWORD"),
      },
      bob: {
        email: required("ONIR_ACCOUNT_BOB_EMAIL"),
        password: required("ONIR_ACCOUNT_BOB_PASSWORD"),
      },
      marker: required("ONIR_ACCOUNT_ALICE_MARKER"),
      publicUrl: process.env.ONIR_ACCOUNT_PUBLIC_URL,
      variant: process.env.ONIR_ACCOUNT_VARIANT ?? "starter",
    }
  : null;

test.use({
  trace: "off",
  screenshot: "off",
  video: "off",
  ...(process.env.ONIR_ACCOUNT_BASIC_USER && process.env.ONIR_ACCOUNT_BASIC_PASSWORD
    ? {
        httpCredentials: {
          username: process.env.ONIR_ACCOUNT_BASIC_USER,
          password: process.env.ONIR_ACCOUNT_BASIC_PASSWORD,
        },
      }
    : {}),
});

async function login(page: Page, user: { email: string; password: string }): Promise<void> {
  await page.locator('input[type="email"]').first().fill(user.email);
  await page.locator('input[type="password"]').first().fill(user.password);
  await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(page.getByRole("button", { name: "Se déconnecter", exact: true })).toBeVisible();
}

test("M01 — logout réel, erreur réseau, autre acteur et révocation deux nœuds", async ({
  page,
}) => {
  test.skip(!enabled, "Recette M01 opt-in avec fixtures explicites");
  if (fixture === null) throw new Error("Fixture manquante");
  const { base, token, alice, bob, node1, node2, marker } = fixture;
  expect(node1 !== node2, "Deux origines de nœuds distinctes obligatoires").toBe(true);
  const target = fixture.publicUrl ?? `${base}/l/${encodeURIComponent(token)}`;
  expect(new URL(target).origin).toBe(new URL(base).origin);
  expect(["starter", "native", "iframe"]).toContain(fixture.variant);
  const markerLocator = () =>
    fixture.variant === "iframe"
      ? page.frameLocator("iframe.template-frame").getByText(marker, { exact: false })
      : page.getByText(marker, { exact: false });
  const sessionPath = `/api/app-auth/session?token=${encodeURIComponent(token)}`;
  const logout = page.getByRole("button", { name: "Se déconnecter", exact: true });

  await page.goto(target);
  await expect(logout).toHaveCount(0);
  await login(page, alice); // état Host après login sans rechargement
  // The local fixture runner pins exact versions and distinguishes SDK from fallback.
  const expectedVersion = process.env.ONIR_ACCOUNT_EXPECT_STARTER_VERSION;
  if (expectedVersion === "1.11.0") {
    await expect(
      page
        .locator("onirtech-template-starter")
        .getByRole("button", { name: "Se déconnecter", exact: true }),
    ).toBeVisible();
    await expect(
      page
        .locator(".registered-account-controls")
        .getByRole("button", { name: "Se déconnecter", exact: true }),
    ).toHaveCount(0);
  } else if (expectedVersion === "1.10.2") {
    await expect(page.locator(".account-fallback-host onirtech-template-starter")).toBeVisible();
    await expect(
      page.locator(".registered-account-controls").getByRole("button", {
        name: "Se déconnecter",
        exact: true,
      }),
    ).toBeVisible();
  } else if (expectedVersion === "native") {
    await expect(page.locator("onirtech-template-starter, iframe.template-frame")).toHaveCount(0);
    await expect(
      page.locator(".registered-account-controls").getByRole("button", {
        name: "Se déconnecter",
        exact: true,
      }),
    ).toBeVisible();
  }
  await expect(markerLocator().first()).toBeVisible();
  const oldCookie = (await page.context().cookies(base)).find((c) => c.name === "app_user_session");
  if (!oldCookie?.value) throw new Error("Cookie session Alice absent");
  // Contrôle positif réel de la même session sur les deux nœuds.
  for (const node of [node1, node2]) {
    const response = await page.request.get(node + sessionPath, {
      headers: { Cookie: `app_user_session=${oldCookie.value}` },
    });
    expect(response.ok()).toBe(true);
    expect((await response.json()).authenticated).toBe(true);
  }
  const historyResponse = await page.request.get(
    `${base}/api/chat/history?token=${encodeURIComponent(token)}`,
  );
  expect(historyResponse.ok()).toBe(true);
  const history = (await historyResponse.json()).conversations as { id: string }[];
  expect(history.length).toBeGreaterThan(0);

  await page.reload(); // état SSR de l'utilisateur déjà connecté
  await expect(logout).toBeVisible();
  await expect(markerLocator().first()).toBeVisible();

  // Une panne ne doit ni prétendre avoir révoqué la session ni réafficher ses données.
  await page.route("**/api/app-auth/logout", (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: '{"error":"recette"}',
    }),
  );
  await logout.click();
  await expect(page.getByRole("alert").filter({ hasText: "n’a pas été confirmée" })).toContainText(
    "n’a pas été confirmée",
  );
  await expect(page.getByText(marker, { exact: false })).toHaveCount(0);
  await expect(page.locator("onirtech-template-starter, iframe.template-frame")).toHaveCount(0);
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
  // Panne simulée seulement : la session est encore valide (contrôle positif).
  const stillAuthenticated = await page.request.get(base + sessionPath);
  expect((await stillAuthenticated.json()).authenticated).toBe(true);

  await page.unroute("**/api/app-auth/logout");
  await page.getByRole("button", { name: "Réessayer la déconnexion" }).click();
  await expect(page.getByRole("button", { name: "Se connecter", exact: true })).toBeVisible();
  await expect(page.getByText(marker, { exact: false })).toHaveCount(0);
  await expect(page.locator("iframe.template-frame")).toHaveCount(0);
  for (const node of [node1, node2]) {
    const response = await page.request.get(node + sessionPath, {
      headers: { Cookie: `app_user_session=${oldCookie.value}` },
    });
    expect(response.ok()).toBe(true);
    expect((await response.json()).authenticated).toBe(false);
  }

  await login(page, bob); // même contexte navigateur, cookie réel
  await expect(markerLocator()).toHaveCount(0);
  const otherHistory = await page.request.get(
    `${base}/api/chat/history?token=${encodeURIComponent(token)}`,
  );
  expect(otherHistory.ok()).toBe(true);
  const bobIds = new Set(
    (await otherHistory.json()).conversations.map((c: { id: string }) => c.id),
  );
  expect(history.every((c) => !bobIds.has(c.id))).toBe(true);
  const foreign = await page.request.post(`${base}/api/chat/history/open`, {
    data: { token, conversationId: history[0]!.id },
  });
  expect([401, 403, 404]).toContain(foreign.status());

  await logout.click();
  await expect(page.getByRole("button", { name: "Se connecter", exact: true })).toBeVisible();
  await login(page, alice);
  const own = await page.request.post(`${base}/api/chat/history/open`, {
    data: { token, conversationId: history[0]!.id },
  });
  expect(own.ok()).toBe(true); // logout n'a supprimé aucun historique
  await logout.click();
  await expect(page.getByRole("button", { name: "Se connecter", exact: true })).toBeVisible();
});
