// @vitest-environment happy-dom
import { act, type ComponentProps, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LinksTable } from "@/components/links/LinksTable";
import type { ChatbotDraftRow, ChatLinkRow } from "@/components/links/types";
import { ToastProvider } from "@/components/ui/ToastProvider";

const navigation = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), openBuilder: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, refresh: navigation.refresh }),
}));
vi.mock("@/components/chatbot-builder/ChatbotBuilderProvider", () => ({
  useChatbotBuilder: () => ({ openBuilder: navigation.openBuilder, builderOpen: false }),
}));
// The image itself is not part of this test. All list controls and the Modal are real.
vi.mock("@/components/links/ChatbotTemplatePreview", () => ({
  ChatbotTemplatePreview: () => null,
}));

const now = "2026-12-26T12:00:00.000Z";
const project: ChatLinkRow = {
  id: "project-a",
  organizationId: "org-a",
  label: "Boutique Mada",
  description: "Catalogue",
  type: "standard",
  surface: "page",
  identificationMode: "anonymous",
  appUserId: null,
  createdBy: "creator-a",
  createdByLabel: "Alice",
  actif: true,
  expiresAt: null,
  sources: { connaissances: false, phototheque: false, lien: false },
  confidentialiteId: null,
  userStateEnabled: false,
  visualTemplateId: null,
  visualTemplateVersion: null,
  visualTemplateConfig: {},
  visualTemplateParams: {},
  widgetConfig: {},
  aiProviderId: null,
  aiModel: null,
  visitCount: 2,
  lastVisitAt: null,
  createdAt: now,
  url: null,
};
const draft: ChatbotDraftRow = {
  id: "draft-a",
  organizationId: "org-a",
  createdBy: "creator-a",
  createdByLabel: "Alice",
  label: "Site en préparation",
  state: { step: 0 },
  createdAt: now,
  updatedAt: now,
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  navigation.push.mockClear();
  navigation.refresh.mockClear();
  navigation.openBuilder.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  try {
    await act(async () => root.unmount());
  } finally {
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});

async function render(overrides: Partial<ComponentProps<typeof LinksTable>> = {}) {
  await act(async () => {
    root.render(
      createElement(
        ToastProvider,
        null,
        createElement(LinksTable, {
          canCreate: true,
          canImport: true,
          canExport: true,
          initialLinks: [project],
          initialDrafts: [draft],
          aiProviders: [],
          nowIso: now,
          ...overrides,
        }),
      ),
    );
  });
}

function button(name: string, scope: ParentNode = document): HTMLButtonElement {
  const match = Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).find((node) =>
    node.textContent?.trim().includes(name),
  );
  if (!match) throw new Error(`Bouton absent : ${name}`);
  return match;
}

async function click(name: string, scope: ParentNode = document) {
  await act(async () => button(name, scope).click());
}

function dialog(): HTMLElement {
  const element = document.querySelector<HTMLElement>('[role="dialog"]');
  if (!element) throw new Error("Modale absente");
  return element;
}

function headings() {
  return Array.from(container.querySelectorAll(".chatbot-card h2"), (node) => node.textContent);
}

describe("Espace projets — création, permissions et liste", () => {
  it("affiche les projets et brouillons réels, conserve les filtres et les actions", async () => {
    await render();
    expect(container.querySelector("h1")?.textContent).toBe("Mes projets");
    expect(headings()).toEqual([project.label, draft.label]);
    expect(container.querySelector('a[href="/liens/importer"]')?.textContent).toBe(
      "Importer un projet",
    );
    expect(container.querySelector(".chatbots-hero")).toBeNull();

    await click("Actifs");
    expect(headings()).toEqual([project.label]);
    await act(async () =>
      container.querySelector<HTMLButtonElement>(".chatbot-card-manage")?.click(),
    );
    expect(navigation.push).toHaveBeenLastCalledWith("/liens/project-a/modifier");
    await click("Brouillons");
    expect(headings()).toEqual([draft.label]);
    await act(async () =>
      container.querySelector<HTMLButtonElement>(".chatbot-card-manage")?.click(),
    );
    expect(navigation.push).toHaveBeenLastCalledWith("/liens/brouillons/draft-a");

    await click("Tous");
    expect(headings()).toEqual([project.label, draft.label]);
    await click("Sélectionner");
    expect(container.querySelector('[aria-label="Sélectionner « Boutique Mada »"]')).not.toBeNull();
    await click("Terminer");
    expect(headings()).toEqual([project.label, draft.label]);
  });

  it("ne crée pas de projet fictif dans un état vide", async () => {
    await render({ initialLinks: [], initialDrafts: [] });
    expect(headings()).toEqual([]);
    expect(container.textContent).toContain("Aucun projet pour le moment");
    expect(button("Nouveau projet", container)).toBeDefined();
  });

  it("ne présente pas les actions de création et d'import sans droit", async () => {
    await render({ canCreate: false, canImport: false });
    expect(container.textContent).not.toContain("Nouveau projet");
    expect(container.querySelector('a[href="/liens/importer"]')).toBeNull();
    expect(headings()).toEqual([project.label, draft.label]);
  });

  it("ouvre les trois chemins réels et referme la modale après chaque choix", async () => {
    await render();
    for (const [label, expected] of [
      ["Créer manuellement", "/liens/nouveau"],
      ["Réutiliser un projet", "/liens/importer"],
    ] as const) {
      await click("Nouveau projet");
      expect(dialog().querySelectorAll(".new-chatbot-choice")).toHaveLength(3);
      await click(label, dialog());
      expect(navigation.push).toHaveBeenLastCalledWith(expected);
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    }
    await click("Nouveau projet");
    await click("Créer avec l’IA", dialog());
    expect(navigation.openBuilder).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("cache la réutilisation sans droit d'import et conserve l'annulation clavier", async () => {
    await render({ canImport: false });
    const trigger = button("Nouveau projet", container);
    trigger.focus();
    await click("Nouveau projet");
    expect(dialog().querySelectorAll(".new-chatbot-choice")).toHaveLength(2);
    expect(dialog().textContent).not.toContain("Réutiliser un projet");
    await act(async () =>
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    );
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(navigation.push).not.toHaveBeenCalled();
    expect(navigation.openBuilder).not.toHaveBeenCalled();
  });
});
