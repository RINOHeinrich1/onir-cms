import { type APIRequestContext, expect, type Page, test } from "@playwright/test";

const enabled = process.env.ONIR_ACCOUNT_M04 === "1";
const base = process.env.E2E_BASE_URL ?? "",
  node2 = process.env.ONIR_ACCOUNT_NODE2 ?? "";
const token = process.env.ONIR_ACCOUNT_TOKEN ?? "",
  otherToken = process.env.ONIR_ACCOUNT_OTHER_TOKEN ?? "";
const aliceEmail = process.env.ONIR_ACCOUNT_ALICE_EMAIL ?? "",
  alicePassword = process.env.ONIR_ACCOUNT_ALICE_PASSWORD ?? "";
const bobEmail = process.env.ONIR_ACCOUNT_BOB_EMAIL ?? "",
  bobPassword = process.env.ONIR_ACCOUNT_BOB_PASSWORD ?? "";
const oldMarker = process.env.ONIR_ACCOUNT_ALICE_MARKER ?? "";
const smtp = process.env.ONIR_ACCOUNT_M04_SMTP_HTTP ?? "";
const smtpPort = Number(process.env.ONIR_ACCOUNT_M04_SMTP_PORT);
const linkId = process.env.ONIR_ACCOUNT_M04_LINK_ID ?? "";
const version = process.env.ONIR_ACCOUNT_EXPECT_STARTER_VERSION ?? "";
const otherEmail = process.env.ONIR_ACCOUNT_OTHER_EMAIL ?? "",
  otherPassword = process.env.ONIR_ACCOUNT_OTHER_PASSWORD ?? "";
const preference = "/api/app-auth/two-factor/preference";
test.use({ trace: "off", screenshot: "off", video: "off" });
async function login(
  request: APIRequestContext,
  node: string,
  email: string,
  password: string,
  link = token,
) {
  return request.post(`${node}/api/app-auth/login`, { data: { token: link, email, password } });
}
async function auth(request: APIRequestContext, node: string, link = token, cookie?: string) {
  const res = await request.get(
    `${node}/api/app-auth/session?token=${encodeURIComponent(link)}`,
    cookie ? { headers: { Cookie: cookie } } : {},
  );
  expect(res.status()).toBe(200);
  return (await res.json()).authenticated === true;
}
async function cookie(request: APIRequestContext) {
  const value = (await request.storageState()).cookies.find(
    (c) => c.name === "app_user_session",
  )?.value;
  expect(Boolean(value)).toBe(true);
  return `app_user_session=${value}`;
}
async function latest(email: string, after = 0): Promise<{ code: string; sequence: number }> {
  const response = await fetch(`${smtp}/latest?to=${encodeURIComponent(email)}`, {
    redirect: "error",
    cache: "no-store",
  });
  expect(response.status).toBe(200);
  const m = (await response.json()) as { code: string; sequence: number };
  expect(typeof m.code === "string" && /^\d{6}$/.test(m.code) && m.sequence > after).toBe(true);
  return m;
}
async function mode(value: "accept" | "reject") {
  const res = await fetch(`${smtp}/mode?mode=${value}`, { method: "POST", redirect: "error" });
  expect(res.status).toBe(200);
}
async function loginUi(page: Page) {
  await page.locator('input[type="email"]').first().fill(aliceEmail);
  await page.locator('input[type="password"]').first().fill(alicePassword);
  await page.getByRole("button", { name: "Se connecter", exact: true }).click();
}
async function codeUi(page: Page, code: string) {
  await page.locator('input[autocomplete="one-time-code"]').fill(code);
  await page.getByRole("button", { name: "Valider le code", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sécurité du compte", exact: true })).toBeVisible();
}
async function openSecurity(page: Page) {
  await page.getByRole("button", { name: "Sécurité du compte", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Sécurité du compte" });
  await expect(
    dialog.getByRole("heading", { name: "Double authentification email" }),
  ).toBeVisible();
  return dialog;
}
async function changePreference(page: Page, enable: boolean, previousSequence = 0) {
  const dialog = await openSecurity(page);
  await expect(
    dialog.getByText(enable ? "Protection : désactivée." : "Protection : activée.", {
      exact: true,
    }),
  ).toBeVisible();
  await dialog
    .getByRole("button", { name: enable ? "Activer la 2FA" : "Désactiver la 2FA", exact: true })
    .click();
  await dialog.getByLabel("Mot de passe pour la 2FA").fill(alicePassword);
  await dialog.getByRole("button", { name: "Envoyer le code de confirmation" }).click();
  await expect(dialog.getByLabel("Code de confirmation 2FA")).toBeVisible();
  const message = await latest(aliceEmail, previousSequence);
  await dialog.getByLabel("Code de confirmation 2FA").fill(message.code);
  await dialog.getByRole("button", { name: "Confirmer le changement de 2FA" }).click();
  await expect(page.getByRole("button", { name: "Se connecter", exact: true })).toBeVisible();
  await expect(page.getByText(oldMarker, { exact: false })).toHaveCount(0);
  return message;
}
test("M04 — SMTP réel, préférence, fail closed, politique obligatoire et multi-nœuds", async ({
  page,
  playwright,
  browser,
}) => {
  test.skip(!enabled, "Recette M04 opt-in");
  test.setTimeout(240000);
  expect(
    Boolean(
      base &&
        node2 &&
        token &&
        otherToken &&
        linkId &&
        smtp &&
        aliceEmail &&
        alicePassword &&
        bobEmail &&
        bobPassword,
    ),
  ).toBe(true);
  expect(["127.0.0.1", "localhost", "[::1]"].includes(new URL(smtp).hostname)).toBe(true);
  expect(base !== node2).toBe(true);
  expect(
    aliceEmail === otherEmail && alicePassword === otherPassword,
    "Même email/mot de passe sur deux liens",
  ).toBe(true);
  const bob = await playwright.request.newContext(),
    second = await playwright.request.newContext();
  const foreign = await playwright.request.newContext(),
    replay = await playwright.request.newContext();
  const blocked = await playwright.request.newContext(),
    adminContext = await browser.newContext();
  const adminPage = await adminContext.newPage();
  const admin = adminPage.request;
  const settings = (status: "active" | "disabled") => ({
    host: "127.0.0.1",
    port: smtpPort,
    secure: false,
    username: "",
    fromEmail: "m04@example.test",
    fromName: "M04 local",
    replyTo: "",
    status,
  });
  try {
    await mode("accept");
    expect(
      (
        await admin.post(`${base}/api/auth/login`, {
          data: {
            email: process.env.ONIR_ACCOUNT_M04_ADMIN_EMAIL,
            password: process.env.ONIR_ACCOUNT_M04_ADMIN_PASSWORD,
          },
        })
      ).status(),
    ).toBe(200);
    await page.goto(`${base}/l/${encodeURIComponent(token)}`);
    await loginUi(page);
    await expect(
      page.getByRole("button", { name: "Sécurité du compte", exact: true }),
    ).toBeVisible();
    if (version === "1.14.0") {
      await expect(
        page
          .locator("onirtech-template-starter")
          .getByRole("button", { name: "Sécurité du compte", exact: true }),
      ).toBeVisible();
      await expect(
        page
          .locator(".registered-account-controls")
          .getByRole("button", { name: "Sécurité du compte", exact: true }),
      ).toHaveCount(0);
    } else {
      await expect(
        page
          .locator(".registered-account-controls")
          .getByRole("button", { name: "Sécurité du compte", exact: true }),
      ).toBeVisible();
    }
    const firstCookie = await cookie(page.request);
    expect((await login(second, node2, aliceEmail, alicePassword)).status()).toBe(200);
    const secondCookie = await cookie(second);
    expect((await login(bob, base, bobEmail, bobPassword)).status()).toBe(200);
    const bobCookie = await cookie(bob);
    expect((await login(foreign, base, otherEmail, otherPassword, otherToken)).status()).toBe(200);
    // Negative delivery proof: the SMTP server rejects DATA, not a mocked HTTP response.
    await mode("reject");
    const refused = await bob.post(node2 + preference, {
      data: { token, action: "start", enable: true, currentPassword: bobPassword },
    });
    expect(refused.status()).toBe(502);
    const unchanged = await bob.get(`${node2 + preference}?token=${encodeURIComponent(token)}`);
    expect((await unchanged.json()).personal).toBe(false);
    expect(await auth(bob, base)).toBe(true);
    await mode("accept");

    const activated = await changePreference(page, true);
    for (const node of [base, node2]) {
      for (const old of [firstCookie, secondCookie])
        expect(await auth(replay, node, token, old)).toBe(false);
      expect(await auth(bob, node)).toBe(true);
      expect(await auth(foreign, node, otherToken)).toBe(true);
    }
    // Required by personal preference, both configured-but-failing and missing/disabled SMTP.
    await mode("reject");
    expect((await login(blocked, node2, aliceEmail, alicePassword)).status()).toBe(502);
    expect(await auth(blocked, base)).toBe(false);
    await mode("accept");
    expect(
      (
        await admin.put(`${base}/api/organization/email-settings`, { data: settings("disabled") })
      ).status(),
    ).toBe(200);
    expect((await login(blocked, base, aliceEmail, alicePassword)).status()).toBe(502);
    expect(await auth(blocked, node2)).toBe(false);
    expect((await login(foreign, node2, otherEmail, otherPassword, otherToken)).status()).toBe(200);
    expect(await auth(foreign, node2, otherToken)).toBe(true);
    await adminPage.goto(`${base}/liens/${linkId}/identification`);
    await expect(
      adminPage.getByText("Transport email indisponible.", { exact: false }),
    ).toBeVisible();
    expect(
      (
        await admin.put(`${base}/api/organization/email-settings`, { data: settings("active") })
      ).status(),
    ).toBe(200);

    await loginUi(page);
    await expect(page.locator('input[autocomplete="one-time-code"]')).toBeVisible();
    expect(await auth(page.request, base)).toBe(false);
    let code = await latest(aliceEmail, activated.sequence);
    if (version === "1.14.0" || version === "native") {
      // Real elapsed cooldown: test the actual new Starter resend mediation.
      await page.waitForTimeout(31000);
      await page.getByRole("button", { name: "Renvoyer le code", exact: true }).click();
      await expect
        .poll(async () => {
          const r = await fetch(`${smtp}/latest?to=${encodeURIComponent(aliceEmail)}`);
          return (await r.json()).sequence;
        })
        .toBeGreaterThan(code.sequence);
      await expect(
        page
          .getByText(
            version === "native"
              ? "Un nouveau code de connexion a été envoyé."
              : "Un nouveau code a été envoyé.",
            { exact: false },
          )
          .first(),
      ).toBeVisible();
      const replacement = await latest(aliceEmail, code.sequence);
      expect(replacement.code === code.code).toBe(false);
      await page.locator('input[autocomplete="one-time-code"]').fill(code.code);
      await page.getByRole("button", { name: "Valider le code", exact: true }).click();
      await expect(
        page.getByText("Code invalide ou expiré", { exact: false }).first(),
      ).toBeVisible();
      code = replacement;
    }
    await codeUi(page, code.code);
    await expect(page.getByText(oldMarker, { exact: false }).first()).toBeVisible();
    const personalCookie = await cookie(page.request);

    // Actual backoffice warning and policy update as a normal organization admin.
    await adminPage.reload();
    await adminPage.getByLabel("Double authentification obligatoire (code email)").check();
    await expect(
      adminPage.getByText("L’activation déconnecte immédiatement", { exact: false }),
    ).toBeVisible();
    adminPage.once("dialog", (dialog) => dialog.accept());
    const saved = adminPage.waitForResponse(
      (r) => r.url().endsWith(`/api/links/${linkId}`) && r.request().method() === "PATCH",
    );
    await adminPage.getByRole("button", { name: "Enregistrer", exact: true }).click();
    expect((await saved).status()).toBe(200);
    for (const node of [base, node2]) {
      expect(await auth(replay, node, token, personalCookie)).toBe(false);
      expect(await auth(replay, node, token, bobCookie)).toBe(false);
      expect(await auth(foreign, node, otherToken)).toBe(true);
    }
    expect(
      (
        await admin.put(`${base}/api/organization/email-settings`, { data: settings("disabled") })
      ).status(),
    ).toBe(200);
    expect((await login(blocked, node2, bobEmail, bobPassword)).status()).toBe(502);
    expect(await auth(blocked, node2)).toBe(false);
    expect(
      (
        await admin.put(`${base}/api/organization/email-settings`, { data: settings("active") })
      ).status(),
    ).toBe(200);
    const bobLogin = await login(blocked, node2, bobEmail, bobPassword);
    expect(bobLogin.status()).toBe(200);
    const pending = await bobLogin.json();
    expect(pending.step).toBe("two_factor");
    expect(await auth(blocked, node2)).toBe(false);
    const bobMessage = await latest(bobEmail);
    expect(
      (
        await blocked.post(`${node2}/api/app-auth/two-factor/verify`, {
          data: { token, challengeId: pending.challengeId, code: bobMessage.code },
        })
      ).status(),
    ).toBe(200);
    expect(await auth(blocked, node2)).toBe(true);
    const state = await blocked.get(`${node2 + preference}?token=${encodeURIComponent(token)}`);
    expect(await state.json()).toMatchObject({ personal: false, mandatory: true, effective: true });
    expect(
      (
        await blocked.post(node2 + preference, {
          data: { token, action: "start", enable: true, currentPassword: bobPassword },
        })
      ).status(),
    ).toBe(403);

    // Remove mandatory policy: the personal option is preserved, not silently off.
    expect(
      (
        await admin.patch(`${base}/api/links/${linkId}`, {
          data: { registrationTwoFactorRequired: false },
        })
      ).status(),
    ).toBe(200);
    await page.goto(`${base}/l/${encodeURIComponent(token)}`);
    await loginUi(page);
    await expect(page.locator('input[autocomplete="one-time-code"]')).toBeVisible();
    const last = await latest(aliceEmail, code.sequence);
    await codeUi(page, last.code);
    const stateAlice = await page.request.get(
      `${base + preference}?token=${encodeURIComponent(token)}`,
    );
    expect(await stateAlice.json()).toMatchObject({
      personal: true,
      mandatory: false,
      effective: true,
    });
    if (version === "1.14.0") {
      // Earlier real resend already waited 31 seconds, so the preference cooldown elapsed.
      await changePreference(page, false, last.sequence);
      await loginUi(page);
      await expect(
        page.getByRole("button", { name: "Sécurité du compte", exact: true }),
      ).toBeVisible();
      expect(await auth(page.request, base)).toBe(true);
      const after = await page.request.get(
        `${base + preference}?token=${encodeURIComponent(token)}`,
      );
      expect(await after.json()).toMatchObject({
        personal: false,
        mandatory: false,
        effective: false,
      });
    }
  } finally {
    await mode("accept").catch(() => undefined);
    await admin
      .put(`${base}/api/organization/email-settings`, { data: settings("active") })
      .catch(() => undefined);
    await Promise.all([
      bob.dispose(),
      second.dispose(),
      foreign.dispose(),
      replay.dispose(),
      blocked.dispose(),
      adminContext.close(),
    ]);
  }
});
