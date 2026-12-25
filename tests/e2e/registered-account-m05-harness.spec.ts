import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { OnirtechContext } from "../../packages/template-sdk/src/types";

const dirs = process.env.ONIR_ACCOUNT_M05_HARNESS_DIR;
test.use({ trace: "off", screenshot: "off", video: "off" });
for (const stack of ["vanilla", "react", "vue"] as const) {
  test(`M05 — harness généré ${stack}, SDK local, simulation sans réseau CMS`, async ({ page }) => {
    test.skip(!dirs, "Harness M05 opt-in");
    test.setTimeout(90000);
    const cwd = join(dirs!, `demo-${stack}`);
    const manifestPath = join(cwd, "onirtech.template.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    const child = spawn(process.execPath, ["harness/host.mjs", "--dir", ".", "--port", "0"], {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));
    try {
      const origin = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Harness non démarré")), 10000);
        let output = "";
        child.stdout.on("data", (chunk) => {
          output += String(chunk);
          const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
          if (match) {
            clearTimeout(timer);
            resolve(match[0]);
          }
        });
        child.once("error", (err) => {
          clearTimeout(timer);
          reject(err);
        });
        child.once("exit", () => {
          clearTimeout(timer);
          reject(new Error("Harness arrêté"));
        });
      });
      let unexpected = 0;
      await page.route("**/*", (route) => {
        const u = new URL(route.request().url());
        if (
          u.origin !== origin ||
          (u.pathname.startsWith("/api/") && u.pathname !== "/api/chat/source-resource")
        ) {
          unexpected++;
          return route.abort();
        }
        return route.continue();
      });
      const el = page.locator(manifest.ui.element);
      const ready = () =>
        expect
          .poll(() =>
            el.evaluate((node) =>
              Boolean((node as unknown as { onirtechContext?: unknown }).onirtechContext),
            ),
          )
          .toBe(true);
      await page.goto(`${origin}/?phase=chat&registered=1`);
      await ready();
      await expect(page.getByText("HARNESS / MOCK", { exact: false })).toBeVisible();
      // Default templates don't advertise an account UI.
      expect(
        await el.evaluate((node) => {
          const ctx = (node as unknown as { onirtechContext: OnirtechContext }).onirtechContext;
          return (
            ctx.state.account?.profileAvailable === false &&
            ctx.state.account?.securityAvailable === false
          );
        }),
      ).toBe(true);
      // Test the opt-in capabilities on this same framework/element/harness,
      // not on a hand-written substitute. Manifest is disposable.
      manifest.capabilities = [
        ...new Set([...manifest.capabilities, "account", "accountProfile", "accountSecurity"]),
      ];
      await writeFile(manifestPath, JSON.stringify(manifest));
      await page.reload();
      await ready();
      const results = await el.evaluate(async (node) => {
        const ctx = (node as unknown as { onirtechContext: OnirtechContext }).onirtechContext;
        const profile = await ctx.actions.loadAccountProfile?.();
        if (profile?.status !== "ok") return false;
        const edited = await ctx.actions.updateAccountProfile?.({
          revision: profile.profile.revision,
          nom: "M05 mock",
        });
        return (
          ctx.state.account?.authenticated === true &&
          ctx.state.account?.securityAvailable === true &&
          edited?.status === "ok" &&
          edited.profile.nom === "M05 mock" &&
          edited.profile.email === "profil@example.test"
        );
      });
      expect(results).toBe(true);
      await el.evaluate((node) =>
        (
          node as unknown as { onirtechContext: OnirtechContext }
        ).onirtechContext.actions.openAccountSecurity?.(),
      );
      // Native dialog has no aria-label in original harness: assert actual heading.
      await expect(page.getByRole("heading", { name: "Sécurité du compte (mock)" })).toBeVisible();
      await expect(page.locator("dialog input")).toHaveCount(0);
      await page.getByRole("button", { name: "Simuler un changement de mot de passe" }).click();
      await expect
        .poll(() =>
          el.evaluate((node) => {
            const ctx = (node as unknown as { onirtechContext: OnirtechContext }).onirtechContext;
            return ctx.state.account?.authenticated === false && ctx.state.messages.length === 0;
          }),
        )
        .toBe(true);
      expect(
        await el.evaluate(async (node) => {
          const ctx = (node as unknown as { onirtechContext: OnirtechContext }).onirtechContext;
          return (await ctx.actions.loadAccountProfile?.())?.status === "error";
        }),
      ).toBe(true);
      expect(unexpected, "Aucune connexion réelle").toBe(0);
    } finally {
      child.kill("SIGTERM");
      await closed;
    }
  });
}
