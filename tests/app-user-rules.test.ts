import { describe, expect, it } from "vitest";
import { appUserContext, validateAppUser } from "@/domain/app-user-rules";
import type { AppUser } from "@/domain/entities/app-user";
import {
  appUserOriginFiltersValue,
  appUserOriginFilterValue,
  parseAppUserOriginFilter,
  parseAppUserOriginFilters,
} from "@/domain/entities/app-user";

describe("validateAppUser — RM-APP_USER-001", () => {
  it("accepte un utilisateur complet et normalise", () => {
    const result = validateAppUser({
      nom: "  Rakoto  ",
      prenom: "Jean",
      nature: "physique",
      email: "JEAN@Exemple.com",
      activite: "Commerce",
      fonction: "Gérant",
      detail: "Vu au salon.",
    });
    expect(result).toEqual({
      ok: true,
      value: {
        nom: "Rakoto",
        prenom: "Jean",
        nature: "physique",
        email: "jean@exemple.com",
        activite: "Commerce",
        fonction: "Gérant",
        detail: "Vu au salon.",
      },
    });
  });

  it("refuse sans nom, email invalide ou nature inconnue", () => {
    const result = validateAppUser({ nom: "", email: "pas-un-email", nature: "robot" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.map((error) => error.field).sort()).toEqual(["email", "nature", "nom"]);
    }
  });

  it("refuse une entrée non-objet", () => {
    expect(validateAppUser(null).ok).toBe(false);
    expect(validateAppUser("texte").ok).toBe(false);
  });
});

describe("appUserContext", () => {
  it("compose le contexte sans les champs vides", () => {
    const appUser: AppUser = {
      id: "1",
      organizationId: "org-1",
      nom: "Rakoto",
      prenom: "",
      nature: "morale",
      email: "contact@societe.mg",
      activite: "",
      fonction: "Direction",
      detail: "",
      origine: "saisie",
      lienId: null,
      lienLabel: null,
      contactMissing: false,
      createdBy: null,
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
    };
    expect(appUserContext(appUser)).toBe(
      "Nom : Rakoto\nNature : personne morale\nEmail : contact@societe.mg\nFonction : Direction",
    );
  });
});

describe("filtre d'origine des utilisateurs", () => {
  it("parse les valeurs manuelles et les libellés de liens", () => {
    expect(parseAppUserOriginFilter(undefined)).toBeNull();
    expect(parseAppUserOriginFilter("inconnu")).toBeNull();
    expect(parseAppUserOriginFilter("manuel")).toEqual({ kind: "manuel" });
    expect(parseAppUserOriginFilter("lien:Campagne été")).toEqual({
      kind: "lien",
      label: "Campagne été",
    });
    expect(parseAppUserOriginFilter("lien:")).toEqual({ kind: "lien", label: "" });
  });

  it("sérialise le filtre pour l'URL", () => {
    expect(appUserOriginFilterValue(null)).toBeNull();
    expect(appUserOriginFilterValue({ kind: "manuel" })).toBe("manuel");
    expect(parseAppUserOriginFilters(["manuel", "lien:Campagne été"])).toEqual([
      { kind: "manuel" },
      { kind: "lien", label: "Campagne été" },
    ]);
    expect(
      appUserOriginFiltersValue([{ kind: "manuel" }, { kind: "lien", label: "Campagne été" }]),
    ).toEqual(["manuel", "lien:Campagne été"]);
    expect(appUserOriginFilterValue({ kind: "lien", label: "Campagne été" })).toBe(
      "lien:Campagne été",
    );
  });
});
