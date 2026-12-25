import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";

const enabled = process.env.ONIR_ACCOUNT_M05 === "1";
const base = process.env.E2E_BASE_URL ?? "";
const node2 = process.env.ONIR_ACCOUNT_NODE2 ?? "";
const token = process.env.ONIR_ACCOUNT_TOKEN ?? "";
const marker = process.env.ONIR_ACCOUNT_ALICE_MARKER ?? "";
const variant = process.env.ONIR_ACCOUNT_VARIANT ?? "";
const edge = process.env.ONIR_ACCOUNT_M05_EDGE_URL ?? "";
const alice = {
  email: process.env.ONIR_ACCOUNT_ALICE_EMAIL ?? "",
  password: process.env.ONIR_ACCOUNT_ALICE_PASSWORD ?? "",
};
const bob = {
  email: process.env.ONIR_ACCOUNT_BOB_EMAIL ?? "",
  password: process.env.ONIR_ACCOUNT_BOB_PASSWORD ?? "",
};
const path = `/api/app-auth/session?token=${encodeURIComponent(token)}`;
test.use({
  trace: "off",
  video: "off",
  screenshot: "off",
  launchOptions: { channel: "chromium", ignoreDefaultArgs: ["--disable-back-forward-cache"] },
});
const isIframe = variant === "iframe";
const target = (page: Page) => (isIframe ? page.frameLocator("iframe.template-frame") : page);
const control = (page: Page, name: string) =>
  target(page).getByRole("button", { name, exact: true });
const visibleHistory = (page: Page) => target(page).getByText(marker, { exact: false }).first();
const form = (page: Page) => page.getByRole("button", { name: "Se connecter", exact: true });
async function signIn(page: Page, user = alice) {
  await expect(form(page)).toBeVisible();
  await page.locator('input[type="email"]').first().fill(user.email);
  await page.locator('input[type="password"]').first().fill(user.password);
  await form(page).click();
  await expect(control(page, "Se déconnecter")).toBeVisible();
}
async function auth(page: Page, origin: string, cookie?: string) {
  const r = await page.request.get(
    origin + path,
    cookie ? { headers: { Cookie: `app_user_session=${cookie}` } } : {},
  );
  expect(r.status()).toBe(200);
  return (await r.json()).authenticated === true;
}
async function verifyControls(page: Page) {
  if (isIframe) {
    const frame = page.locator("iframe.template-frame");
    await expect(frame).toHaveAttribute("sandbox", "allow-scripts allow-forms");
    // Only this attached frame can ask the host to open an account dialog.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const forged = { __onirtech: 1, action: "openAccountSecurity" };
          const listener = (event: MessageEvent) => {
            if (event.source === window && event.data?.action === "openAccountSecurity") {
              window.removeEventListener("message", listener);
              requestAnimationFrame(() => resolve());
            }
          };
          window.addEventListener("message", listener);
          window.postMessage(forged, "*");
        }),
    );
    await expect(page.getByRole("dialog", { name: "Sécurité du compte" })).toHaveCount(0);
    const probe = target(page).locator("onirtech-template-account-m05-iframe");
    const privateKeys = await probe.evaluate(async (el) => {
      const ctx = (
        el as unknown as {
          onirtechContext: {
            state: unknown;
            actions: { loadAccountProfile(): Promise<{ status: string; profile?: unknown }> };
          };
        }
      ).onirtechContext;
      const r = await ctx.actions.loadAccountProfile();
      return {
        ok: r.status === "ok",
        privateKeys: /sessionToken|passwordHash|credentialVersion|currentPassword|newPassword/.test(
          JSON.stringify({ state: ctx.state, result: r }),
        ),
      };
    });
    expect(privateKeys).toEqual({ ok: true, privateKeys: false });
    // A native window with an opaque origin cannot read parent cookies/document.
    expect(
      await probe.evaluate(() => {
        try {
          void window.parent.document.body;
          return false;
        } catch {
          return true;
        }
      }),
    ).toBe(true);
  }
  await control(page, "Mon profil").click();
  const profile = page.getByRole("dialog", { name: "Mon profil" });
  await expect(profile).toBeVisible();
  await expect(profile.getByLabel("Email de connexion")).toHaveValue(alice.email);
  const field = process.env.ONIR_ACCOUNT_PROFILE_FIELD;
  if (field)
    await expect(
      profile.getByLabel(field === "alias" ? "Alias" : "Entreprise", { exact: false }),
    ).toBeVisible();
  const updated = `M05-${randomUUID().slice(0, 8)}`;
  await profile.getByLabel("Prénom", { exact: true }).fill(updated);
  await profile.getByRole("button", { name: "Enregistrer mon profil" }).click();
  await expect(profile.getByText("Votre profil a été enregistré.")).toBeVisible();
  await profile.getByRole("button", { name: "Fermer" }).click();
  await control(page, "Mon profil").click();
  await expect(profile.getByLabel("Prénom", { exact: true })).toHaveValue(updated);
  await profile.getByRole("button", { name: "Fermer" }).click();
  await control(page, "Sécurité du compte").click();
  const security = page.getByRole("dialog", { name: "Sécurité du compte" });
  await expect(security.getByLabel("Mot de passe actuel", { exact: true })).toBeVisible();
  if (isIframe)
    await expect(
      page
        .frameLocator("iframe.template-frame")
        .locator('input[type="password"],input[autocomplete="one-time-code"]'),
    ).toHaveCount(0);
  await security.getByRole("button", { name: "Fermer" }).click();
}
async function accountJourney(page: Page, url: string) {
  const origin = new URL(url).origin;
  await page.goto(url);
  await signIn(page);
  await expect(visibleHistory(page)).toBeVisible();
  expect(await auth(page, origin)).toBe(true);
  await page.reload();
  await expect(control(page, "Se déconnecter")).toBeVisible();
  await expect(visibleHistory(page)).toBeVisible();
  await verifyControls(page);
  const saved = (await page.context().cookies(origin)).find(
    (c) => c.name === "app_user_session",
  )?.value;
  expect(Boolean(saved)).toBe(true);
  expect(await auth(page, node2, saved)).toBe(true);

  // Two independent tabs: one active, one on a different document with a
  // navigation history. No direct injection of a positive login cookie.
  const sibling = await page.context().newPage();
  const back = await page.context().newPage();
  try {
    await sibling.goto(url);
    await expect(visibleHistory(sibling)).toBeVisible();
    await back.addInitScript(() => {
      window.addEventListener("pageshow", (event) => {
        if (event.persisted) localStorage.setItem("m05-bfcache-observed", "yes");
      });
    });
    await back.goto(url);
    await back.evaluate(() => localStorage.removeItem("m05-bfcache-observed"));
    await expect(visibleHistory(back)).toBeVisible();
    await back.goto(origin + (edge && origin === edge ? "/health" : "/api/health"));
    if (isIframe || origin === edge) {
      await page.route("**/api/app-auth/logout", (route) =>
        route.fulfill({
          status: 503,
          contentType: "application/json",
          body: '{"error":"recette"}',
        }),
      );
      await control(page, "Se déconnecter").click();
      await expect(
        page.getByRole("alert").filter({ hasText: "n’a pas été confirmée" }),
      ).toBeVisible();
      await expect(page.locator("iframe.template-frame,onirtech-template-starter")).toHaveCount(0);
      expect(await auth(page, origin)).toBe(true);
      await page.unroute("**/api/app-auth/logout");
      await page.getByRole("button", { name: "Réessayer la déconnexion" }).click();
    } else await control(page, "Se déconnecter").click();
    await expect(form(page)).toBeVisible();
    await expect(form(sibling)).toBeVisible();
    await expect(sibling.getByText(marker, { exact: false })).toHaveCount(0);
    if (isIframe) await expect(sibling.locator("iframe.template-frame")).toHaveCount(0);
    await back.goBack({ waitUntil: "commit" });
    await expect(form(back)).toBeVisible();
    await expect(back.getByText(marker, { exact: false })).toHaveCount(0);
    if (isIframe) await expect(back.locator("iframe.template-frame")).toHaveCount(0);
    const persisted = await back.evaluate(
      () => localStorage.getItem("m05-bfcache-observed") === "yes",
    );
    const standalone = edge !== "" && origin === new URL(edge).origin;
    console.log(
      `M05 navigation arrière sûre; BFCache réellement observé = ${persisted}; surface = ${standalone ? "standalone" : "publique"}`,
    );
    if (standalone)
      expect(persisted, "BFCache réel requis sur le standalone registered").toBe(true);
    expect(await auth(page, base, saved)).toBe(false);
    expect(await auth(page, node2, saved)).toBe(false);
    await signIn(page, bob);
    // With an authenticated Bob, the iframe should exist but not contain Alice.
    await expect(target(page).getByText(marker, { exact: false })).toHaveCount(0);
    await control(page, "Se déconnecter").click();
    await expect(form(page)).toBeVisible();
    await signIn(page);
    await expect(visibleHistory(page)).toBeVisible();
    await control(page, "Se déconnecter").click();
    await expect(form(page)).toBeVisible();
  } finally {
    await sibling.close();
    await back.close();
  }
}

test("M05 — surface publique réelle, fallback, compte, onglets et navigation arrière", async ({
  page,
}) => {
  test.skip(!enabled, "Recette M05 opt-in");
  test.setTimeout(180000);
  expect(
    Boolean(
      base &&
        node2 &&
        token &&
        marker &&
        alice.email &&
        alice.password &&
        bob.email &&
        bob.password,
    ),
  ).toBe(true);
  expect(["starter", "native", "iframe"]).toContain(variant);
  await accountJourney(page, `${base}/l/${encodeURIComponent(token)}`);
});

test("M05 — artefact standalone réel, edge et restauration de session", async ({ page }) => {
  test.skip(
    !enabled || variant === "native",
    "Pas de standalone natif : artefact exige un template",
  );
  test.setTimeout(180000);
  expect(Boolean(edge)).toBe(true);
  expect(new URL(edge).hostname === "127.0.0.1" && edge !== base).toBe(true);
  await accountJourney(page, `${edge}/`);
});

test("M05 — aperçu backoffice isolé, profil fictif et sécurité sans secrets", async ({ page }) => {
  test.skip(!enabled || variant === "native", "Pas de preview template natif");
  const linkId = process.env.ONIR_ACCOUNT_M05_LINK_ID ?? "";
  const login = await page.request.post(`${base}/api/auth/login`, {
    data: {
      email: process.env.ONIR_ACCOUNT_M05_ADMIN_EMAIL,
      password: process.env.ONIR_ACCOUNT_M05_ADMIN_PASSWORD,
    },
  });
  expect(login.status()).toBe(200);
  let calls = 0;
  await page.route(/\/api\/(app-auth|chat)(\/|\?|$)/, (route) => {
    calls++;
    return route.abort();
  });
  await page.goto(`${base}/liens/${linkId}/apercu?embed=1&surface=page`);
  await expect(
    page.getByText("Aperçu simulé — ne saisissez aucun identifiant réel."),
  ).toBeVisible();
  if (!isIframe) {
    await expect(form(page).or(control(page, "Se déconnecter"))).toBeVisible();
    if (await form(page).isVisible())
      await signIn(page, { email: "preview@example.test", password: "Preview!synthetic" });
  }
  await expect(control(page, "Se déconnecter")).toBeVisible();
  await expect(target(page).getByText(marker, { exact: false })).toHaveCount(0);
  await control(page, "Mon profil").click();
  const profile = page.getByRole("dialog", { name: "Mon profil" });
  await expect(profile).toBeVisible();
  const email = profile.getByLabel("Email de connexion");
  await expect(email).toHaveValue("profil@example.test");
  expect((await email.inputValue()) !== alice.email).toBe(true);
  await profile.getByRole("button", { name: "Fermer" }).click();
  await control(page, "Sécurité du compte").click();
  const security = page.getByRole("dialog", { name: "Sécurité du compte" });
  await expect(
    security.getByText("Simulation uniquement. Ne saisissez aucun mot de passe réel."),
  ).toBeVisible();
  await expect(
    security.locator('input[type="password"],input[autocomplete="one-time-code"]'),
  ).toHaveCount(0);
  await security.getByRole("button", { name: "Simuler un changement de mot de passe" }).click();
  await expect(control(page, "Se déconnecter")).toHaveCount(0);
  await page.reload();
  await expect(control(page, "Se déconnecter")).toHaveCount(0);
  expect(calls, "Aucune route chat/auth réelle dans l'aperçu").toBe(0);
});

test("M05 — changement de mot de passe iframe, formulaire hôte et réelle révocation", async ({
  page,
}) => {
  test.skip(!enabled || !isIframe, "Recette spécifique iframe organisation");
  const next = `M05!${randomUUID()}`;
  await page.goto(`${base}/l/${encodeURIComponent(token)}`);
  await signIn(page);
  const saved = (await page.context().cookies(base)).find(
    (c) => c.name === "app_user_session",
  )?.value;
  expect(Boolean(saved)).toBe(true);
  await control(page, "Sécurité du compte").click();
  const dialog = page.getByRole("dialog", { name: "Sécurité du compte" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Mot de passe actuel", { exact: true }).fill(alice.password);
  await dialog.getByLabel("Nouveau mot de passe", { exact: true }).fill(next);
  await dialog.getByLabel("Confirmer le nouveau mot de passe", { exact: true }).fill(next);
  await expect(
    page
      .frameLocator("iframe.template-frame")
      .locator('input[type="password"],input[autocomplete="one-time-code"]'),
  ).toHaveCount(0);
  let changed = false;
  await page.route("**/api/app-auth/password", async (route) => {
    const res = await route.fetch();
    const payload = await res.json();
    changed =
      res.status() === 200 &&
      payload.ok === true &&
      res.headers()["cache-control"]?.includes("no-store") === true;
    await route.fulfill({ response: res });
  });
  await dialog.getByRole("button", { name: "Changer mon mot de passe" }).click();
  await expect(form(page)).toBeVisible();
  expect(changed).toBe(true);
  expect(await auth(page, base, saved)).toBe(false);
  expect(await auth(page, node2, saved)).toBe(false);
  const bad = await page.request.post(`${base}/api/app-auth/login`, {
    data: { token, email: alice.email, password: alice.password },
  });
  expect(bad.ok()).toBe(false);
  await signIn(page, { email: alice.email, password: next });
  await expect(visibleHistory(page)).toBeVisible();
});
