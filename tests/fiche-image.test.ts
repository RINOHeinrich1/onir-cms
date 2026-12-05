import { describe, expect, it } from "vitest";
import type { TemplateField } from "@/domain/entities/chat-template";
import { ficheDashboardFieldResourceUrl, ficheImageSource } from "@/lib/fiche-image";

const FILE_FIELD: TemplateField = {
  name: "fichier",
  label: "Photo",
  type: "file",
  required: false,
};

describe("ficheImageSource", () => {
  it("retourne la clé de stockage sous forme d'URL protégée", () => {
    expect(ficheImageSource([FILE_FIELD], { fichier: "orgs/x/photo.png" })).toBe(
      "/api/fiches/photo?key=orgs%2Fx%2Fphoto.png",
    );
  });

  it("conserve une URL d'image externe", () => {
    expect(ficheImageSource([FILE_FIELD], { fichier: "https://cdn.test/photo.png" })).toBe(
      "https://cdn.test/photo.png",
    );
  });

  it("ne considère pas un lien métier comme une image", () => {
    expect(ficheImageSource([], { url: "https://example.test" })).toBeNull();
  });
});

const ORG = "12345678-1234-1234-1234-123456789abc";
const UUID = "98765432-1234-1234-1234-123456789abc";
const LEGACY = `orgs/${ORG}/${UUID}.png`;
const PDF = `orgs/${ORG}/fiche-resources/${UUID}.pdf`;
const IMAGE = `orgs/${ORG}/fiche-resources/${UUID}.webp`;

describe("ressources de fiche dans le dashboard", () => {
  it("résout les anciennes photos, les nouvelles images et les PDF vers la bonne route", () => {
    expect(ficheDashboardFieldResourceUrl(LEGACY, "file")).toBe(
      `/api/fiches/photo?key=${encodeURIComponent(LEGACY)}`,
    );
    expect(ficheDashboardFieldResourceUrl(IMAGE, "image")).toBe(
      `/api/fiches/resource?key=${encodeURIComponent(IMAGE)}`,
    );
    expect(ficheDashboardFieldResourceUrl(PDF, "file")).toBe(
      `/api/fiches/resource?key=${encodeURIComponent(PDF)}`,
    );
  });

  it("normalise les références déjà encapsulées dans les anciennes routes", () => {
    expect(
      ficheDashboardFieldResourceUrl(`/api/fiches/photo?key=${encodeURIComponent(PDF)}`, "file"),
    ).toBe(`/api/fiches/resource?key=${encodeURIComponent(PDF)}`);
    expect(ficheDashboardFieldResourceUrl(`${UUID}.png`, "image")).toBe(
      `/api/fiches/photo?key=${encodeURIComponent(`${UUID}.png`)}`,
    );
  });

  it("préserve les URL externes et refuse les références mal formées ou les schémas actifs", () => {
    expect(ficheDashboardFieldResourceUrl("https://example.test/doc.pdf", "file")).toBe(
      "https://example.test/doc.pdf",
    );
    for (const value of [
      "javascript:alert(1)",
      "data:text/html,x",
      "//example.test/x",
      "/\\example.test/x",
      "/api/fiches/resource?key=invalide",
      PDF,
    ]) {
      expect(ficheDashboardFieldResourceUrl(value, "image")).toBeNull();
    }
  });

  it("ne prend pas un PDF ou une vidéo pour l'image principale", () => {
    for (const value of [
      PDF,
      `/api/fiches/resource?key=${encodeURIComponent(PDF)}`,
      "https://example.test/clip.mp4",
    ]) {
      expect(ficheImageSource([FILE_FIELD], { fichier: value })).toBeNull();
    }
  });
});
