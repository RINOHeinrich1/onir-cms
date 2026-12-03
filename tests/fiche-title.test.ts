import { describe, expect, it } from "vitest";
import type { TemplateField } from "@/domain/entities/chat-template";
import { ficheTitle } from "@/lib/fiche-title";

const fields: TemplateField[] = [
  { name: "nom", label: "Nom", type: "text", required: true },
  { name: "description", label: "Description", type: "textarea", required: false },
];

describe("ficheTitle", () => {
  it("utilise le premier champ texte exploitable", () => {
    expect(ficheTitle(fields, { nom: "  Hôtel Anosibe  " })).toBe("Hôtel Anosibe");
  });

  it("tronque proprement", () => {
    expect(ficheTitle(fields, { nom: "a".repeat(100) }, 10)).toBe("aaaaaaaaa…");
  });

  it("retombe sur un fallback jamais vide", () => {
    expect(ficheTitle(fields, {}, 80, "Fiche du 03/12/2026")).toBe("Fiche du 03/12/2026");
  });
});
