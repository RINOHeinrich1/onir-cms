import { describe, expect, it } from "vitest";
import type { EvidenceQuery } from "@/domain/preview-evidence";
import {
  createBrowserPreviewDomSource,
  waitForPreviewDocument,
} from "@/infrastructure/browser/preview-dom-source";

function fakeElement(): Element {
  const element = {
    tagName: "DIV",
    id: "hero",
    attributes: [
      { name: "id", value: "hero" },
      { name: "data-onir-id", value: "hero" },
    ],
    textContent: "A vous le contrôle",
    parentElement: null,
    shadowRoot: null,
    ownerDocument: {
      defaultView: {
        getComputedStyle: () => ({
          getPropertyValue: (name: string) =>
            name === "background-color" ? "rgb(242, 239, 232)" : "",
        }),
      },
    },
    getRootNode: () => ({ host: null }),
  };
  return element as unknown as Element;
}

const query: EvidenceQuery = {
  ids: ["hero"],
  texts: ["A vous le controle"],
  attributes: {},
  styles: { "background-color": "#f2efe8" },
};

describe("adapter DOM navigateur", () => {
  it("extrait les entités et styles calculés", () => {
    const element = fakeElement();
    const document = {
      body: { querySelectorAll: () => [element] },
    } as unknown as Document;
    const source = createBrowserPreviewDomSource(document);
    const nodes = source.collect(query);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]?.id).toBe("hero");
    expect(nodes[0]?.text).toContain("contrôle");
    expect(nodes[0]?.styles["background-color"]).toBe("rgb(242, 239, 232)");
  });

  it("respecte la limite de nœuds", () => {
    const elements = [fakeElement(), fakeElement(), fakeElement()];
    const document = {
      body: { querySelectorAll: () => elements },
    } as unknown as Document;
    const source = createBrowserPreviewDomSource(document, { maxNodes: 2 });
    expect(source.collect(query)).toHaveLength(2);
  });

  it("attend un document de prévisualisation disponible", async () => {
    const document = { body: {} } as unknown as Document;
    const iframe = { contentDocument: document } as HTMLIFrameElement;
    await expect(waitForPreviewDocument(iframe, { timeoutMs: 100 })).resolves.toBe(document);
  });
});
