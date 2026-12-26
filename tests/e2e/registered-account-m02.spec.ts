import { expect, type Page, test } from "@playwright/test";
import type { AccountProfile } from "../../src/domain/account-profile";

const enabled = process.env.ONIR_ACCOUNT_M02 === "1";
const token = process.env.ONIR_ACCOUNT_TOKEN ?? "";
const otherToken = process.env.ONIR_ACCOUNT_OTHER_TOKEN ?? "";
const field = process.env.ONIR_ACCOUNT_PROFILE_FIELD ?? "";
const node2 = process.env.ONIR_ACCOUNT_NODE2 ?? "";
const base = process.env.E2E_BASE_URL ?? "";
const version = process.env.ONIR_ACCOUNT_EXPECT_STARTER_VERSION;
const path = `/api/app-auth/profile?token=${encodeURIComponent(token)}`;

test.use({ trace: "off", screenshot: "off", video: "off" });
async function login(page: Page, name: "ALICE" | "BOB") {
  await page
    .locator('input[type="email"]')
    .first()
    .fill(process.env[`ONIR_ACCOUNT_${name}_EMAIL`] ?? "");
  await page
    .locator('input[type="password"]')
    .first()
    .fill(process.env[`ONIR_ACCOUNT_${name}_PASSWORD`] ?? "");
  await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(page.getByRole("button", { name: "Mon profil", exact: true })).toBeVisible();
}

test("M02 — profil réel, valeurs typées, conflit, compte différent et révocation", async ({
  page,
}) => {
  test.skip(!enabled, "Recette M02 opt-in");
  expect(token && otherToken && node2 && base && node2 !== base).toBeTruthy();
  await page.goto(`${base}/l/${encodeURIComponent(token)}`);
  expect((await page.request.get(base + path)).status()).toBe(401);
  await login(page, "ALICE");
  await expect(
    page
      .locator(".registered-account-controls")
      .getByRole("button", { name: "Sécurité du compte", exact: true }),
  ).toBeVisible();
  const button = page.getByRole("button", { name: "Mon profil", exact: true });
  if (version === "1.12.0") {
    await expect(
      page.locator("onirtech-template-starter").getByRole("button", { name: "Mon profil" }),
    ).toBeVisible();
    await expect(
      page.locator(".registered-account-controls").getByRole("button", { name: "Mon profil" }),
    ).toHaveCount(0);
  } else {
    await expect(
      page.locator(".registered-account-controls").getByRole("button", { name: "Mon profil" }),
    ).toBeVisible();
  }
  const initial = await page.request.get(base + path);
  expect(initial.status()).toBe(200);
  expect(initial.headers()["cache-control"]).toContain("no-store");
  const before = (await initial.json()) as AccountProfile;
  expect(before.nom).toBe("Alice");
  expect(before.email).toBe(process.env.ONIR_ACCOUNT_ALICE_EMAIL);
  expect(JSON.stringify(before)).not.toContain("private-storage-reference-m02");
  expect(before.fields.map((entry) => entry.name)).toEqual(
    field ? [field, "quantite", "choix", "document"] : [],
  );
  await button.click();
  const dialog = page.getByRole("dialog", { name: "Mon profil" });
  await expect(dialog.getByLabel("Email de connexion")).toHaveValue(before.email);
  await expect(dialog.getByLabel("Email de connexion")).toHaveAttribute("readonly", "");
  await dialog.getByLabel("Prénom", { exact: true }).fill("Alice-modifiée");
  if (field) {
    const label = field === "alias" ? "Alias *" : "Entreprise *";
    await dialog.getByLabel(label, { exact: true }).fill("Profil-Alice");
    await expect(dialog.getByLabel("Quantité *")).toHaveValue("0");
    await dialog.getByLabel("B", { exact: true }).check();
  }
  const savedPromise = page.waitForResponse(
    (r) => r.url().endsWith("/api/app-auth/profile") && r.request().method() === "PATCH",
  );
  await dialog.getByRole("button", { name: "Enregistrer mon profil" }).click();
  expect((await savedPromise).status()).toBe(200);
  await expect(dialog.getByText("Votre profil a été enregistré.")).toBeVisible();
  await dialog.getByRole("button", { name: "Fermer" }).click();
  const currentResponse = await page.request.get(node2 + path);
  expect(currentResponse.status()).toBe(200);
  const current = (await currentResponse.json()) as AccountProfile;
  expect(current.prenom).toBe("Alice-modifiée");
  if (field) {
    expect(current.fields.find((f) => f.name === field)?.value).toBe("Profil-Alice");
    expect(current.fields.find((f) => f.name === "quantite")?.value).toBe(0);
    expect(current.fields.find((f) => f.name === "choix")?.value).toEqual(["A", "B"]);
  }
  const save = (url: string, body: Record<string, unknown>) =>
    page.request.patch(url + "/api/app-auth/profile", { data: { token, ...body } });
  expect((await save(base, { revision: before.revision, prenom: "obsolète" })).status()).toBe(409);
  expect(
    (await save(base, { revision: current.revision, email: "autre@example.test" })).status(),
  ).toBe(400);
  expect((await save(base, { revision: current.revision, appUserId: "falsifié" })).status()).toBe(
    400,
  );
  expect(
    (
      await save(base, { revision: current.revision, profileData: { document: "injecté" } })
    ).status(),
  ).toBe(400);
  if (field)
    expect(
      (await save(base, { revision: current.revision, profileData: { [field]: "" } })).status(),
    ).toBe(400);
  const pair = await Promise.all([
    save(base, { revision: current.revision, prenom: "Concurrent A" }),
    save(node2, { revision: current.revision, prenom: "Concurrent B" }),
  ]);
  expect(pair.map((r) => r.status()).sort()).toEqual([200, 409]);
  expect(
    (
      await page.request.get(`${base}/api/app-auth/profile?token=${encodeURIComponent(otherToken)}`)
    ).status(),
  ).toBe(401);
  const oldCookie = (await page.context().cookies(base)).find((c) => c.name === "app_user_session");
  expect(oldCookie?.value).toBeTruthy();
  await page.getByRole("button", { name: "Se déconnecter", exact: true }).click();
  await expect(page.getByRole("button", { name: "Se connecter", exact: true })).toBeVisible();
  expect(
    (
      await page.request.get(node2 + path, {
        headers: { Cookie: `app_user_session=${oldCookie?.value}` },
      })
    ).status(),
  ).toBe(401);
  await login(page, "BOB");
  await button.click();
  await expect(dialog.getByLabel("Email de connexion")).toHaveValue(
    process.env.ONIR_ACCOUNT_BOB_EMAIL ?? "",
  );
  await expect(dialog.getByLabel("Nom *", { exact: true })).toHaveValue("Bob");
  await expect(dialog.getByLabel("Prénom", { exact: true })).toHaveValue("");
  if (field)
    await expect(dialog.getByLabel(field === "alias" ? "Alias *" : "Entreprise *")).not.toHaveValue(
      "Profil-Alice",
    );
});
