import { describe, expect, it } from "vitest";
import type { TemplateField } from "@/domain/entities/chat-template";
import { ficheImageSource } from "@/lib/fiche-image";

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
