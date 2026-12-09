import { act } from "react";
import { expect, it } from "vitest";
import { createMockContext, mountTemplate } from "@onirtech/template-sdk/testing";
import "../src/index.js";

const ELEMENT = "__ELEMENT__";

// React 19 : les mises à jour de test doivent être enveloppées dans `act`.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

it("affiche le titre du paramètre", () => {
  const ctx = createMockContext({ params: { titre: "Album souvenirs" } });
  let el;

  act(() => {
    ({ el } = mountTemplate(ELEMENT, ctx));
  });

  expect(el.shadowRoot.textContent).toContain("Album souvenirs");
});

it("passe du formulaire au chat à la mise à jour du contexte", () => {
  let el;
  let update;

  act(() => {
    ({ el, update } = mountTemplate(ELEMENT, createMockContext()));
  });

  act(() => {
    update(
      createMockContext({
        state: { phase: "chat", messages: [{ role: "assistant", content: "Bonjour" }] },
      }),
    );
  });

  expect(el.shadowRoot.textContent).toContain("Bonjour");
});

it("affiche les sources génériques et remplace le snapshot du message", () => {
  let mounted;
  act(() => { mounted = mountTemplate(ELEMENT, createMockContext({
      state: {
        phase: "chat",
        messages: [{ id: "m-source", role: "assistant", content: "Voici la fiche", sources: [{
          id: "f1", modelKey: "catalogue", label: "Exemple générique",
          fields: [{ key: "nom", label: "Nom", type: "text", value: "Produit A" },
            { key: "image", label: "Image", type: "image", value: "https://example.test/photo.png" }],
        }] }],
      },
    })); });
  const root = mounted.el.shadowRoot;
  expect(root.textContent).toContain("Produit A");
  expect(root.querySelector(".source-preview").getAttribute("loading")).toBe("lazy");
  act(() => { mounted.update(createMockContext({ state: { phase: "chat", messages: [{ id: "m-source", content: "Révisé", sources: [] }] } })); });
  expect(root.querySelectorAll(".source-card")).toHaveLength(0);
  expect(root.textContent).toContain("Révisé");
  act(() => { mounted.unmount(); });
});
