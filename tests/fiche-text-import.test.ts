import { expect, it } from "vitest";
import type { TemplateField } from "@/domain/entities/chat-template";
import { mapImportedText, textImportMappings } from "@/domain/fiche-text-import";

const field = (name: string, type: TemplateField["type"], required = true): TemplateField => ({
  name,
  label: name,
  type,
  required,
});
it("importe vers un modèle arbitraire par correspondance textuelle", () => {
  const mappings = textImportMappings([
    field("nom", "text"),
    field("description", "textarea"),
    field("prix", "number", false),
  ]);
  expect(mappings).toHaveLength(2);
  expect(mapImportedText({ titre: " A ", contenu: " B " }, mappings[0]!)).toEqual({
    nom: "A",
    description: "B",
  });
});
it("exclut les modèles exigeant des champs supplémentaires et privilégie la correspondance historique", () => {
  expect(
    textImportMappings([
      field("titre", "text"),
      field("contenu", "textarea"),
      field("prix", "number"),
    ]),
  ).toEqual([]);
  expect(
    textImportMappings([field("contenu", "textarea"), field("titre", "text")])[0],
  ).toMatchObject({ titleField: "titre", contentField: "contenu" });
});
