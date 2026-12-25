import { type APIRequestContext, expect, type Page, test } from "@playwright/test";

const enabled = process.env.ONIR_ACCOUNT_M03 === "1";
const base = process.env.E2E_BASE_URL ?? "";
const node2 = process.env.ONIR_ACCOUNT_NODE2 ?? "";
const token = process.env.ONIR_ACCOUNT_TOKEN ?? "";
const otherToken = process.env.ONIR_ACCOUNT_OTHER_TOKEN ?? "";
const aliceEmail = process.env.ONIR_ACCOUNT_ALICE_EMAIL ?? "";
const alicePassword = process.env.ONIR_ACCOUNT_ALICE_PASSWORD ?? "";
const newPassword = process.env.ONIR_ACCOUNT_NEW_PASSWORD ?? "";
const bobEmail = process.env.ONIR_ACCOUNT_BOB_EMAIL ?? "";
const bobPassword = process.env.ONIR_ACCOUNT_BOB_PASSWORD ?? "";
const version = process.env.ONIR_ACCOUNT_EXPECT_STARTER_VERSION;
const oldMarker = process.env.ONIR_ACCOUNT_ALICE_MARKER ?? "";

test.use({ trace: "off", screenshot: "off", video: "off" });
async function loginUi(page: Page, email: string, password: string) {
  await page.locator('input[type="email"]').first().fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sécurité du compte", exact: true })).toBeVisible();
}
async function loginApi(
  request: APIRequestContext,
  node: string,
  linkToken: string,
  email: string,
  password: string,
) {
  return request.post(node + "/api/app-auth/login", {
    data: { token: linkToken, email, password },
  });
}
async function authenticated(
  request: APIRequestContext,
  node: string,
  linkToken: string,
  cookie?: string,
) {
  const response = await request.get(
    node + "/api/app-auth/session?token=" + encodeURIComponent(linkToken),
    cookie === undefined ? {} : { headers: { Cookie: cookie } },
  );
  expect(response.status()).toBe(200);
  return (await response.json()).authenticated === true;
}
async function cookieFor(request: APIRequestContext) {
  const cookie = (await request.storageState()).cookies.find((c) => c.name === "app_user_session");
  expect(cookie?.value).toBeTruthy();
  return "app_user_session=" + cookie!.value;
}
test("M03 — rotation du mot de passe et révocation réelle de toutes les sessions", async ({
  page,
  playwright,
}) => {
  test.skip(!enabled, "Recette M03 opt-in");
  expect(
    Boolean(base && node2 && token && otherToken && newPassword && alicePassword && oldMarker),
  ).toBe(true);
  expect(base).not.toBe(node2);
  const second = await playwright.request.newContext();
  const foreign = await playwright.request.newContext();
  const bob = await playwright.request.newContext();
  const replay = await playwright.request.newContext();
  try {
    await page.goto(base + "/l/" + encodeURIComponent(token));
    expect(
      (
        await replay.post(base + "/api/app-auth/password", {
          data: { token, currentPassword: alicePassword, newPassword },
        })
      ).status(),
    ).toBe(401);
    await loginUi(page, aliceEmail, alicePassword);
    const security = page.getByRole("button", { name: "Sécurité du compte", exact: true });
    if (version === "1.13.0") {
      await expect(
        page
          .locator("onirtech-template-starter")
          .getByRole("button", { name: "Sécurité du compte" }),
      ).toBeVisible();
      await expect(
        page
          .locator(".registered-account-controls")
          .getByRole("button", { name: "Sécurité du compte" }),
      ).toHaveCount(0);
    } else {
      await expect(
        page
          .locator(".registered-account-controls")
          .getByRole("button", { name: "Sécurité du compte" }),
      ).toBeVisible();
    }
    const firstCookie = await cookieFor(page.request);
    const positive = await loginApi(second, node2, token, aliceEmail, alicePassword);
    expect(positive.status()).toBe(200);
    expect((await positive.json()).step).toBe("authenticated");
    const secondCookie = await cookieFor(second);
    expect(firstCookie === secondCookie).toBe(false);
    const otherEmail = process.env.ONIR_ACCOUNT_OTHER_EMAIL ?? "";
    const otherPassword = process.env.ONIR_ACCOUNT_OTHER_PASSWORD ?? "";
    expect(otherEmail).toBe(aliceEmail);
    expect(otherPassword === alicePassword).toBe(true);
    expect((await loginApi(foreign, base, otherToken, otherEmail, otherPassword)).status()).toBe(
      200,
    );
    expect((await loginApi(bob, base, token, bobEmail, bobPassword)).status()).toBe(200);
    for (const node of [base, node2]) {
      expect(await authenticated(replay, node, token, firstCookie)).toBe(true);
      expect(await authenticated(replay, node, token, secondCookie)).toBe(true);
      expect(await authenticated(foreign, node, otherToken)).toBe(true);
      expect(await authenticated(bob, node, token)).toBe(true);
    }
    const body = { token, currentPassword: alicePassword, newPassword };
    expect(
      (
        await page.request.post(base + "/api/app-auth/password", {
          data: { ...body, appUserId: "bob" },
        })
      ).status(),
    ).toBe(400);
    expect(
      (
        await page.request.post(base + "/api/app-auth/password", {
          data: { ...body, token: otherToken },
        })
      ).status(),
    ).toBe(401);
    await security.click();
    const modal = page.getByRole("dialog", { name: "Sécurité du compte" });
    const fill = async (current: string, next: string, confirm: string) => {
      await modal.getByLabel("Mot de passe actuel", { exact: true }).fill(current);
      await modal.getByLabel("Nouveau mot de passe", { exact: true }).fill(next);
      await modal.getByLabel("Confirmer le nouveau mot de passe", { exact: true }).fill(confirm);
    };
    await fill("incorrect-password", newPassword, newPassword);
    const bad = page.waitForResponse(
      (r) => r.url().endsWith("/api/app-auth/password") && r.request().method() === "POST",
    );
    await modal.getByRole("button", { name: "Changer mon mot de passe" }).click();
    expect((await bad).status()).toBe(400);
    await expect(modal.getByText("Mot de passe actuel incorrect")).toBeVisible();
    expect(await authenticated(second, node2, token)).toBe(true);
    await expect(modal.getByLabel("Mot de passe actuel", { exact: true })).toHaveValue("");
    await fill(alicePassword, newPassword, newPassword);
    let savedResult: { status: number; headers: Record<string, string>; body: unknown } | undefined;
    await page.route("**/api/app-auth/password", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const response = await route.fetch();
      const text = await response.text();
      savedResult = {
        status: response.status(),
        headers: response.headers(),
        body: JSON.parse(text),
      };
      await route.fulfill({ response, body: text });
    });
    await modal.getByRole("button", { name: "Changer mon mot de passe" }).click();
    await expect.poll(() => savedResult?.status).toBe(200);
    expect(savedResult?.body).toEqual({ ok: true });
    expect(savedResult?.headers["cache-control"]).toContain("no-store");
    await page.unroute("**/api/app-auth/password");
    await expect(page.getByRole("button", { name: "Se connecter", exact: true })).toBeVisible();
    await expect(page.getByText(oldMarker, { exact: false })).toHaveCount(0);
    for (const node of [base, node2]) {
      for (const cookie of [firstCookie, secondCookie]) {
        expect(await authenticated(replay, node, token, cookie)).toBe(false);
        const profile = await replay.get(
          node + "/api/app-auth/profile?token=" + encodeURIComponent(token),
          { headers: { Cookie: cookie } },
        );
        expect(profile.status()).toBe(401);
      }
      expect(await authenticated(foreign, node, otherToken)).toBe(true);
      expect(await authenticated(bob, node, token)).toBe(true);
      const old = await loginApi(replay, node, token, aliceEmail, alicePassword);
      expect(old.status()).toBe(400);
    }
    const next = await loginApi(replay, node2, token, aliceEmail, newPassword);
    expect(next.status()).toBe(200);
    expect((await next.json()).step).toBe("authenticated");
    expect(await authenticated(replay, base, token)).toBe(true);
    await loginUi(page, aliceEmail, newPassword);
    await expect(page.getByText(oldMarker, { exact: false }).first()).toBeVisible();
    await page.getByRole("button", { name: "Se déconnecter", exact: true }).click();
    await expect(page.getByRole("button", { name: "Se connecter", exact: true })).toBeVisible();
    await loginUi(page, bobEmail, bobPassword);
    await expect(page.getByText(oldMarker, { exact: false })).toHaveCount(0);
    // DB-backed anti-bruteforce counter with requests alternated between nodes.
    for (let i = 0; i < 5; i++) {
      const wrong = await bob.post((i % 2 === 0 ? base : node2) + "/api/app-auth/password", {
        data: { token, currentPassword: "wrong-password", newPassword },
      });
      expect(wrong.status()).toBe(i === 4 ? 429 : 400);
    }
    expect(
      (
        await bob.post(node2 + "/api/app-auth/password", {
          data: { token, currentPassword: bobPassword, newPassword },
        })
      ).status(),
    ).toBe(429);
    expect(await authenticated(bob, base, token)).toBe(true);
    // Other application: same email and unchanged password still logs in.
    expect((await loginApi(foreign, node2, otherToken, otherEmail, otherPassword)).status()).toBe(
      200,
    );
  } finally {
    await Promise.all([second.dispose(), foreign.dispose(), bob.dispose(), replay.dispose()]);
  }
});
