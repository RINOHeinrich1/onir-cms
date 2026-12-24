import { describe, expect, it, vi } from "vitest";
import {
  appAuthBaseUrl,
  isRegisteredAccountPage,
  publicAuthStep,
  registeredAccountState,
  requestRegisteredLogout,
} from "@/lib/registered-account-logout";

describe("compte registered — état d'affichage", () => {
  it("distingue connexion, session validée et anciens exports standalone", () => {
    const initial = { surface: "page" as const, state: { phase: "auth" } };
    expect(isRegisteredAccountPage(initial)).toBe(true);
    expect(registeredAccountState(initial, "auth")).toEqual({
      mode: "registered",
      authenticated: false,
    });
    expect(registeredAccountState(initial, "chat")).toEqual({
      mode: "registered",
      authenticated: true,
    });
    const direct = {
      surface: "page" as const,
      state: { phase: "chat", account: { mode: "registered" as const, authenticated: true } },
    };
    expect(registeredAccountState(direct, "chat")?.authenticated).toBe(true);
  });

  it.each(["chat", "identity", "otp"])("ne déduit pas le compte depuis phase=%s", (phase) => {
    expect(registeredAccountState({ surface: "page", state: { phase } }, "chat")).toBeUndefined();
  });

  it("n'active pas le compte en widget", () => {
    expect(
      registeredAccountState({ surface: "widget", state: { phase: "auth" } }, "chat"),
    ).toBeUndefined();
  });

  it("conserve l'endpoint auth du runtime", () => {
    expect(appAuthBaseUrl("/api/chat")).toBe("/api/app-auth");
    expect(appAuthBaseUrl("https://example.test/api/chat")).toBe(
      "https://example.test/api/app-auth",
    );
  });

  it("ne transmet pas le token ni des propriétés privées dans le résultat SDK", () => {
    expect(
      publicAuthStep({
        step: "authenticated",
        expiresAt: "2030-01-01",
        sessionToken: "secret",
        passwordHash: "secret",
        user: { appUserId: "private" },
      }),
    ).toEqual({ step: "authenticated", expiresAt: "2030-01-01" });
  });
});

describe("compte registered — confirmation de déconnexion", () => {
  it("attend le résultat positif du serveur", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ok: true }));
    await expect(requestRegisteredLogout("/api/app-auth/logout", request)).resolves.toBeUndefined();
    expect(request).toHaveBeenCalledWith(
      "/api/app-auth/logout",
      expect.objectContaining({ method: "POST", credentials: "include", cache: "no-store" }),
    );
  });

  it.each([
    [500, { ok: true }],
    [403, { error: "refus" }],
    [200, {}],
    [200, { ok: false }],
  ] as const)("refuse HTTP %s sans confirmation valide", async (status, body) => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json(body, { status }));
    await expect(requestRegisteredLogout("/api/app-auth/logout", request)).rejects.toThrow();
  });

  it("refuse réponse illisible et erreur réseau", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("<html>nginx</html>"))
      .mockRejectedValueOnce(new Error("network"));
    await expect(requestRegisteredLogout("/api/app-auth/logout", request)).rejects.toThrow();
    await expect(requestRegisteredLogout("/api/app-auth/logout", request)).rejects.toThrow();
  });
});
