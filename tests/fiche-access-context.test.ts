import { afterEach, describe, expect, it } from "vitest";
import {
  ficheAccessFor,
  verifiedFicheAccessFor,
  verifiedRegisteredAppUserIdFor,
  withFicheAccess,
} from "@/application/fiche-access-context";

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

  it("expose l'identité vérifiée même quand le flag de propriété des fiches est off", () => {
    process.env.ONIR_FICHE_OWNERSHIP = "false";
    withFicheAccess(
      { kind: "registered", organizationId: ORG, linkId: "link-1", appUserId: "alice" },
      () => {
        expect(ficheAccessFor(ORG)).toBeUndefined();
        expect(verifiedFicheAccessFor(ORG)?.kind).toBe("registered");
        expect(verifiedRegisteredAppUserIdFor(ORG, "link-1")).toBe("alice");
        expect(verifiedRegisteredAppUserIdFor(ORG, "other-link")).toBeNull();
        expect(verifiedRegisteredAppUserIdFor(OTHER_ORG, "link-1")).toBeNull();
      },
    );
  });

  it("isole deux contextes asynchrones concurrents et ne laisse aucun résidu", async () => {
    process.env.ONIR_FICHE_OWNERSHIP = "true";
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const run = (user: string, ms: number) =>
      withFicheAccess(
        { kind: "registered", organizationId: ORG, linkId: "link-1", appUserId: user },
        async () => {
          const ctxBefore = ficheAccessFor(ORG);
          const before = ctxBefore?.kind === "registered" ? ctxBefore.appUserId : null;
          await wait(ms);
          const ctxAfter = ficheAccessFor(ORG);
          const after = ctxAfter?.kind === "registered" ? ctxAfter.appUserId : null;
          return [before, after];
        },
      );
    const [alice, bob] = await Promise.all([run("alice", 25), run("bob", 5)]);
    expect(alice).toEqual(["alice", "alice"]);
    expect(bob).toEqual(["bob", "bob"]);
    expect(ficheAccessFor(ORG)).toBeUndefined();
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
