import { expect, it } from "vitest";
import { createMockContext, mountTemplate } from "@onirtech/template-sdk/testing";
import "../src/index.js";

const ELEMENT = "__ELEMENT__";

it("affiche le titre du paramètre", () => {
  const ctx = createMockContext({ params: { titre: "Album souvenirs" } });
  const { el } = mountTemplate(ELEMENT, ctx);

  expect(el.shadowRoot.textContent).toContain("Album souvenirs");
});

it("passe du formulaire au chat à la mise à jour du contexte", () => {
  const ctx = createMockContext();
  const { el, update } = mountTemplate(ELEMENT, ctx);

  expect(el.shadowRoot.textContent).toContain("Démarrer la discussion");

  update(
    createMockContext({
      state: { phase: "chat", messages: [{ role: "assistant", content: "Bonjour" }] },
    }),
  );

  expect(el.shadowRoot.textContent).toContain("Bonjour");
});

it("affiche les sources génériques et remplace le snapshot du message", () => {
  const mounted = mountTemplate(ELEMENT, createMockContext({
      state: {
        phase: "chat",
        messages: [{ id: "m-source", role: "assistant", content: "Voici la fiche", sources: [{
          id: "f1", modelKey: "catalogue", label: "Exemple générique",
          fields: [{ key: "nom", label: "Nom", type: "text", value: "Produit A" },
            { key: "image", label: "Image", type: "image", value: "https://example.test/photo.png" }],
        }] }],
      },
    }));
  const root = mounted.el.shadowRoot;
  expect(root.textContent).toContain("Produit A");
  expect(root.querySelector(".source-preview").getAttribute("loading")).toBe("lazy");
  mounted.update(createMockContext({ state: { phase: "chat", messages: [{ id: "m-source", content: "Révisé", sources: [] }] } }));
  expect(root.querySelectorAll(".source-card")).toHaveLength(0);
  expect(root.textContent).toContain("Révisé");
  mounted.unmount();
});
