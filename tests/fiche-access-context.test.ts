import { afterEach, describe, expect, it } from "vitest";
import { ficheAccessFor, withFicheAccess } from "@/application/fiche-access-context";

const ORG = "org-1";
const OTHER_ORG = "org-2";
const original = process.env.ONIR_FICHE_OWNERSHIP;

afterEach(() => {
  if (original === undefined) delete process.env.ONIR_FICHE_OWNERSHIP;
  else process.env.ONIR_FICHE_OWNERSHIP = original;
});

describe("contexte d'accès des fiches", () => {
  it("ne fournit aucun contexte hors portée ou hors périmètre d'organisation", () => {
    expect(ficheAccessFor(ORG)).toBeUndefined();
    withFicheAccess({ kind: "backoffice", organizationId: ORG }, () => {
      expect(ficheAccessFor(ORG)?.kind).toBe("backoffice");
      expect(ficheAccessFor(OTHER_ORG)).toBeUndefined();
    });
  });

  it("désactive le contexte registered quand le flag est off", () => {
    process.env.ONIR_FICHE_OWNERSHIP = "false";
    withFicheAccess(
      { kind: "registered", organizationId: ORG, linkId: "link-1", appUserId: "alice" },
      () => expect(ficheAccessFor(ORG)).toBeUndefined(),
    );
  });

  it("expose le contexte registered quand le flag est on", () => {
    process.env.ONIR_FICHE_OWNERSHIP = "true";
    withFicheAccess(
      { kind: "registered", organizationId: ORG, linkId: "link-1", appUserId: "alice" },
      () =>
        expect(ficheAccessFor(ORG)).toEqual({
          kind: "registered",
          organizationId: ORG,
          linkId: "link-1",
          appUserId: "alice",
        }),
    );
  });

  it("restaure le contexte imbriqué à la sortie", () => {
    process.env.ONIR_FICHE_OWNERSHIP = "true";
    withFicheAccess({ kind: "backoffice", organizationId: ORG }, () => {
      withFicheAccess(
        { kind: "registered", organizationId: ORG, linkId: "link-1", appUserId: "alice" },
        () => expect(ficheAccessFor(ORG)?.kind).toBe("registered"),
      );
      expect(ficheAccessFor(ORG)?.kind).toBe("backoffice");
    });
  });
});
