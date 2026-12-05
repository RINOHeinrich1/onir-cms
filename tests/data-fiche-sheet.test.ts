import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DataFicheSheet } from "@/components/fiches/DataFicheSheet";
import type { TemplateField } from "@/domain/entities/chat-template";
import { ficheImageSource } from "@/lib/fiche-image";

const ORG = "12345678-1234-1234-1234-123456789abc";
const UUID = "98765432-1234-1234-1234-123456789abc";
const PHOTO = `orgs/${ORG}/${UUID}.png`;
const PDF = `orgs/${ORG}/fiche-resources/${UUID}.pdf`;
const IMAGE = `orgs/${ORG}/fiche-resources/${UUID}.webp`;
const fields: TemplateField[] = [
  { name: "image", label: "Photo", type: "image", required: false },
  { name: "notice", label: "Notice", type: "file", required: false },
  {
    name: "variantes",
    label: "Variantes",
    type: "tableau_de_fiches",
    ficheKey: "variante",
    required: false,
  },
];
const schemas: Record<string, TemplateField[]> = {
  variante: [
    { name: "illustration", label: "Illustration", type: "image", required: false },
    { name: "details", label: "Détails", type: "fiche", ficheKey: "details", required: false },
  ],
  details: [{ name: "pdf", label: "PDF", type: "file", required: false }],
};

describe("DataFicheSheet", () => {
  it("conserve les documents lorsqu'une image principale est affichée", () => {
    const data = { image: PHOTO, notice: PDF };
    const html = renderToStaticMarkup(
      createElement(DataFicheSheet, {
        title: "Produit",
        fields,
        data,
        image: ficheImageSource(fields, data),
        schemas,
        attachmentsByField: new Map(),
      }),
    );
    expect(html).toContain(`/api/fiches/photo?key=${encodeURIComponent(PHOTO)}`);
    expect(html).toContain(`/api/fiches/resource?key=${encodeURIComponent(PDF)}`);
    expect(html).toContain("Notice");
  });

  it("résout les ressources d'une collection et de ses objets enfants", () => {
    const data = {
      variantes: [
        { illustration: IMAGE, details: { pdf: [PDF, "https://example.test/notice.pdf"] } },
      ],
    };
    const html = renderToStaticMarkup(
      createElement(DataFicheSheet, {
        title: "Produit",
        fields,
        data,
        image: null,
        schemas,
        attachmentsByField: new Map(),
      }),
    );
    expect(html).toContain(`/api/fiches/resource?key=${encodeURIComponent(IMAGE)}`);
    expect(html).toContain(`/api/fiches/resource?key=${encodeURIComponent(PDF)}`);
    expect(html).toContain("https://example.test/notice.pdf");
    expect(html).toContain("Illustration");
    expect(html).toContain("PDF");
    expect(html).not.toContain("&quot;pdf&quot;");
  });
});
