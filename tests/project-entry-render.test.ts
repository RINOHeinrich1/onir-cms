// @vitest-environment happy-dom
import { act, type ComponentProps, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatbotCreateForm } from "@/components/links/ChatbotCreateForm";
import { LinksTable } from "@/components/links/LinksTable";
import { PROJECT_ORIENTATIONS } from "@/components/links/project-orientation";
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
          canUpdate: true,
          canRevoke: true,
          canImport: true,
          canExport: true,
          canListAiProviders: true,
          canUseChat: true,
          canViewConversations: true,
          canViewData: true,
          canViewUsers: true,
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
      if (label === "Créer manuellement") await click("Partir librement", dialog());
      expect(navigation.push).toHaveBeenLastCalledWith(expected);
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    }
    await click("Nouveau projet");
    await click("Créer avec l’IA", dialog());
    expect(navigation.push).toHaveBeenLastCalledWith("/projets/nouveau");
    expect(navigation.openBuilder).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("guide les trois orientations sans navigation ni création avant le choix", async () => {
    await render();
    for (const orientation of PROJECT_ORIENTATIONS) {
      navigation.push.mockClear();
      await click("Nouveau projet");
      await click("Créer manuellement", dialog());
      expect(dialog().querySelector("h3")?.textContent).toBe("Quel est votre besoin ?");
      expect(dialog().querySelectorAll(".new-chatbot-choice")).toHaveLength(3);
      expect(document.activeElement).toBe(button("Assistant IA", dialog()));
      expect(navigation.push).not.toHaveBeenCalled();
      expect(navigation.openBuilder).not.toHaveBeenCalled();
      await click(orientation.label, dialog());
      expect(navigation.push).toHaveBeenCalledExactlyOnceWith(
        `/liens/nouveau?orientation=${orientation.id}`,
      );
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    }
  });

  it("revient au choix initial, restitue le focus et réinitialise la modale après Échap", async () => {
    await render();
    const trigger = button("Nouveau projet", container);
    trigger.focus();
    await click("Nouveau projet");
    await click("Créer manuellement", dialog());
    await click("Retour", dialog());
    expect(dialog().querySelector("h3")?.textContent).toBe("Créer un projet");
    expect(document.activeElement).toBe(button("Créer manuellement", dialog()));
    await click("Créer manuellement", dialog());
    await act(async () =>
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    );
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(navigation.push).not.toHaveBeenCalled();
    expect(navigation.openBuilder).not.toHaveBeenCalled();
    await click("Nouveau projet");
    expect(dialog().querySelector("h3")?.textContent).toBe("Créer un projet");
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

describe("UI03 — formulaire manuel monté", () => {
  it("sauvegarde et recharge l’orientation dans le vrai wizard sans créer de brouillon vide", async () => {
    const onCancel = vi.fn();
    const requests: { url: string; method: string; state: Record<string, unknown> }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, options: RequestInit) => {
        const body = JSON.parse(String(options.body)) as { state: Record<string, unknown> };
        requests.push({ url, method: String(options.method), state: body.state });
        return Response.json(
          { draft: { id: "draft-ui03" } },
          { status: options.method === "POST" ? 201 : 200 },
        );
      }),
    );
    const props: ComponentProps<typeof ChatbotCreateForm> = {
      appUsers: [],
      confidentialites: [],
      visualTemplates: [],
      aiProviders: [],
      canAssignAi: true,
      onCreated: vi.fn(),
      onCancel,
    };
    async function renderForm(overrides: Partial<typeof props>, key: string) {
      await act(async () =>
        root.render(
          createElement(
            ToastProvider,
            null,
            createElement(ChatbotCreateForm, { ...props, ...overrides, key }),
          ),
        ),
      );
    }
    function nameInput() {
      const input = container.querySelector<HTMLInputElement>(
        'input[placeholder="Ex. Site de mon entreprise"]',
      );
      if (input === null) throw new Error("Champ de nom orienté absent");
      return input;
    }
    async function fillName(value: string) {
      const input = nameInput();
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      if (setter === undefined) throw new Error("Setter natif absent");
      await act(async () => {
        setter.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }

    await renderForm({ initialOrientation: "website" }, "empty");
    expect(container.querySelector(".chatbot-page-eyebrow")?.textContent).toContain(
      "Site web dynamique",
    );
    expect(nameInput().value).toBe("");
    await click("Annuler", container);
    expect(requests).toEqual([]);
    expect(onCancel).toHaveBeenCalledTimes(1);

    await renderForm({ initialOrientation: "website" }, "new");
    await fillName("Site UI03");
    expect(nameInput().value).toBe("Site UI03");
    await click("Annuler", container); // flushDraft : le vrai mécanisme de sauvegarde
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      url: "/api/chatbot-drafts",
      method: "POST",
      state: { label: "Site UI03", projectOrientation: "website", wizardVersion: 3 },
    });
    const saved = requests[0]?.state;
    if (saved === undefined) throw new Error("Brouillon absent");

    await renderForm({ initialDraft: saved, draftId: "draft-ui03" }, "resumed");
    expect(container.querySelector(".chatbot-page-eyebrow")?.textContent).toContain(
      "Site web dynamique",
    );
    expect(nameInput().value).toBe("Site UI03");
    await fillName("Site UI03 repris");
    await click("Annuler", container);
    expect(requests).toHaveLength(2);
    expect(requests[1]).toMatchObject({
      url: "/api/chatbot-drafts/draft-ui03",
      method: "PATCH",
      state: { label: "Site UI03 repris", projectOrientation: "website", wizardVersion: 3 },
    });
  });
});

const providerProject: ChatLinkRow = {
  ...project,
  id: "project-provider",
  label: "Projet fournisseur",
  surface: "widget",
  aiProviderId: "provider-a",
  aiModel: "gpt-test",
  url: "https://example.test/l/provider",
};

const legacyProject: ChatLinkRow = {
  ...project,
  id: "project-legacy",
  label: "Projet legacy",
  url: null,
  aiProviderId: null,
};

const internalProject: ChatLinkRow = {
  ...project,
  id: "project-internal",
  label: "Assistant interne",
  identificationMode: "internal",
  url: "https://example.test/l/internal",
};

const internalProjectWithoutUrl: ChatLinkRow = {
  ...internalProject,
  id: "project-internal-no-url",
  label: "Assistant interne sans lien",
  url: null,
};

const disabledInternalProject: ChatLinkRow = {
  ...internalProject,
  id: "project-internal-disabled",
  label: "Assistant interne désactivé",
  channels: {
    page: {
      channel: "page",
      enabled: false,
      identificationMode: "internal",
      confidentialiteId: null,
      visualTemplateId: null,
      visualTemplateVersion: null,
      visualTemplateConfig: {},
      visualTemplateParams: {},
      widgetConfig: {},
    },
    widget: {
      channel: "widget",
      enabled: false,
      identificationMode: "anonymous",
      confidentialiteId: null,
      visualTemplateId: null,
      visualTemplateVersion: null,
      visualTemplateConfig: {},
      visualTemplateParams: {},
      widgetConfig: {},
    },
  },
};

const specifiqueProject: ChatLinkRow = {
  ...project,
  id: "project-specifique",
  label: "Lien spécifique",
  type: "specifique",
  identificationMode: "contact",
  appUserId: "app-user-a",
  url: "https://example.test/l/specific",
  aiProviderId: null,
};

const specifiqueLegacyProject: ChatLinkRow = {
  ...specifiqueProject,
  id: "project-specifique-legacy",
  label: "Lien spécifique legacy",
  url: null,
};

const readerCaps = {
  canCreate: false,
  canUpdate: false,
  canRevoke: false,
  canImport: false,
  canExport: false,
  canListAiProviders: false,
  canUseChat: false,
  canViewConversations: true,
  canViewData: true,
  canViewUsers: true,
} as const;

function cardByHeading(label: string): HTMLElement {
  const card = Array.from(container.querySelectorAll<HTMLElement>(".chatbot-card")).find(
    (node) => node.querySelector("h2")?.textContent === label,
  );
  if (card === undefined) throw new Error(`Carte absente : ${label}`);
  return card;
}

function closeDialog(): void {
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
}

describe("Espace projets — permissions fines lecteur / admin", () => {
  it("lecteur : aucune action interdite, seules les consultations autorisées restent visibles", async () => {
    await render({
      ...readerCaps,
      initialLinks: [
        providerProject,
        legacyProject,
        internalProject,
        internalProjectWithoutUrl,
        disabledInternalProject,
      ],
      initialDrafts: [draft],
    });

    expect(container.querySelector("h1")?.textContent).toBe("Mes projets");
    expect(headings()).toEqual([
      providerProject.label,
      legacyProject.label,
      internalProject.label,
      internalProjectWithoutUrl.label,
      disabledInternalProject.label,
      draft.label,
    ]);
    expect(container.textContent).not.toContain("Nouveau projet");
    expect(container.textContent).not.toContain("Importer un projet");
    expect(container.textContent).not.toContain("Sélectionner");
    expect(container.querySelector(".chatbot-card-select")).toBeNull();
    expect(container.querySelector(".links-selection-toolbar")).toBeNull();

    const providerCard = cardByHeading(providerProject.label);
    const readerManageButton =
      providerCard.querySelector<HTMLButtonElement>(".chatbot-card-manage");
    expect(readerManageButton?.textContent).toContain("Consulter");
    expect(readerManageButton?.textContent).not.toContain("Gérer");
    const providerPanel = providerCard.querySelector(".action-menu-panel");
    if (providerPanel === null) throw new Error("Menu projet absent");
    for (const allowed of [
      "Données associées",
      "Paramètres d’affichage",
      "Gérer les utilisateurs",
      "Conversations",
      "Analytique",
      "Ouvrir le projet",
      "Copier le lien",
      "Copier le code widget",
    ]) {
      expect(providerPanel.textContent).toContain(allowed);
    }
    for (const forbidden of [
      "Intelligence artificielle",
      "Méthode d’identification",
      "Confidentialité",
      "Déploiement standalone",
      "Exporter le JSON",
      "Désactiver",
      "Activer",
      "Supprimer",
      "Générer le lien",
    ]) {
      expect(providerPanel.textContent).not.toContain(forbidden);
    }

    const legacyCard = cardByHeading(legacyProject.label);
    const legacyPanel = legacyCard.querySelector(".action-menu-panel");
    expect(legacyPanel?.textContent).not.toContain("Générer le lien");
    expect(legacyPanel?.textContent).not.toContain("Ouvrir le projet");

    const internalCard = cardByHeading(internalProject.label);
    const internalPanel = internalCard.querySelector(".action-menu-panel");
    expect(internalPanel?.textContent).not.toContain("Ouvrir le projet");
    expect(internalPanel?.textContent).toContain("Copier le lien");

    const internalWithoutUrlCard = cardByHeading(internalProjectWithoutUrl.label);
    const internalWithoutUrlPanel = internalWithoutUrlCard.querySelector(".action-menu-panel");
    expect(internalWithoutUrlPanel?.textContent).not.toContain("Ouvrir le projet");
    expect(internalWithoutUrlPanel?.textContent).not.toContain("Copier le lien");
    expect(
      Array.from(internalWithoutUrlCard.querySelectorAll("summary.action-menu-heading")).some(
        (node) => node.textContent === "Actions",
      ),
    ).toBe(false);

    const disabledInternalCard = cardByHeading(disabledInternalProject.label);
    const disabledInternalPanel = disabledInternalCard.querySelector(".action-menu-panel");
    expect(disabledInternalPanel?.textContent).not.toContain("Ouvrir le projet");
    expect(disabledInternalPanel?.textContent).not.toContain("Générer le lien");
    expect(disabledInternalPanel?.textContent).toContain("Copier le lien");

    const draftCard = cardByHeading(draft.label);
    expect(draftCard.textContent).toContain("Brouillon");
    expect(draftCard.textContent).toContain("Sauvegardé le");
    expect(draftCard.textContent).not.toContain("Reprendre");
    expect(draftCard.textContent).not.toContain("Supprimer");
    expect(draftCard.querySelector(".chatbot-card-menu")).toBeNull();
  });

  it("lecteur : modale analytique en lecture seule et fournisseur non consultable", async () => {
    await render({
      ...readerCaps,
      initialLinks: [providerProject, legacyProject, internalProject, disabledInternalProject],
      initialDrafts: [],
      aiProviders: [
        { id: "provider-a", label: "Fournisseur interdit", preset: "openai", defaultModel: null },
      ],
    });

    const providerCard = cardByHeading(providerProject.label);
    await click("Consulter", providerCard);
    expect(dialog().textContent).toContain("Analyse du chatbot");
    expect(dialog().textContent).toContain("Non consultable");
    expect(dialog().textContent).not.toContain("Fournisseur indisponible");
    expect(dialog().textContent).not.toContain("Fournisseur interdit");
    expect(dialog().textContent).not.toContain("Modifier");
    expect(dialog().textContent).not.toContain("Régénérer le lien");
    expect(dialog().textContent).toContain("Voir les conversations");
    expect(dialog().textContent).toContain("Voir les données associées");
    await act(async () => closeDialog());
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    const legacyCard = cardByHeading(legacyProject.label);
    await click("Consulter", legacyCard);
    expect(dialog().textContent).toContain("Lien non généré");
    expect(dialog().textContent).not.toContain("Régénérer le lien");
    expect(dialog().textContent).not.toContain("Modifier");
    await act(async () => closeDialog());

    const internalCard = cardByHeading(internalProject.label);
    await click("Consulter", internalCard);
    expect(dialog().textContent).not.toContain("Aperçu");
    expect(dialog().textContent).not.toContain("Modifier");
    await act(async () => closeDialog());

    const disabledInternalCard = cardByHeading(disabledInternalProject.label);
    await click("Consulter", disabledInternalCard);
    expect(dialog().textContent).not.toContain("Aperçu");
    expect(dialog().textContent).not.toContain("Régénérer le lien");
    expect(dialog().textContent).not.toContain("Modifier");
    expect(navigation.push).not.toHaveBeenCalledWith(`/assistants/${disabledInternalProject.id}`);
    await act(async () => closeDialog());
  });

  it("admin et marketeur : toutes les actions autorisées et fournisseurs restent disponibles", async () => {
    await render({
      initialLinks: [providerProject, legacyProject, internalProject, disabledInternalProject],
      initialDrafts: [draft],
      aiProviders: [
        { id: "provider-a", label: "Fournisseur autorisé", preset: "openai", defaultModel: null },
      ],
    });

    expect(container.textContent).toContain("Nouveau projet");
    expect(container.textContent).toContain("Importer un projet");
    expect(container.textContent).toContain("Sélectionner");
    expect(cardByHeading(draft.label).textContent).toContain("Reprendre");
    expect(cardByHeading(draft.label).querySelector(".chatbot-card-menu")).not.toBeNull();

    const providerCard = cardByHeading(providerProject.label);
    const adminManageButton = providerCard.querySelector<HTMLButtonElement>(".chatbot-card-manage");
    expect(adminManageButton?.textContent).toContain("Gérer");
    expect(adminManageButton?.textContent).not.toContain("Consulter");
    const panel = providerCard.querySelector(".action-menu-panel");
    for (const entry of [
      "Intelligence artificielle",
      "Données associées",
      "Paramètres d’affichage",
      "Gérer les utilisateurs",
      "Méthode d’identification",
      "Confidentialité",
      "Conversations",
      "Analytique",
      "Ouvrir le projet",
      "Copier le lien",
      "Copier le code widget",
      "Déploiement standalone",
      "Exporter le JSON",
      "Désactiver",
      "Supprimer",
    ]) {
      expect(panel?.textContent).toContain(entry);
    }

    await click("Analytique", providerCard);
    expect(dialog().textContent).toContain("Fournisseur autorisé");
    expect(dialog().textContent).toContain("Modifier");
    expect(dialog().textContent).toContain("Aperçu");
    await act(async () => closeDialog());

    const legacyCard = cardByHeading(legacyProject.label);
    const legacyPanel = legacyCard.querySelector(".action-menu-panel");
    expect(legacyPanel?.textContent).toContain("Générer le lien");
    await click("Analytique", legacyCard);
    expect(dialog().textContent).toContain("Régénérer le lien");
    await act(async () => closeDialog());

    const activeInternalCard = cardByHeading(internalProject.label);
    const activeInternalPanel = activeInternalCard.querySelector(".action-menu-panel");
    expect(
      activeInternalPanel?.querySelector(`a[href="/assistants/${internalProject.id}"]`),
    ).not.toBeNull();
    await click("Analytique", activeInternalCard);
    expect(dialog().textContent).toContain("Aperçu");
    await click("Aperçu", dialog());
    expect(navigation.push).toHaveBeenLastCalledWith(`/assistants/${internalProject.id}`);
    await act(async () => closeDialog());

    const disabledInternalCard = cardByHeading(disabledInternalProject.label);
    const disabledInternalPanel = disabledInternalCard.querySelector(".action-menu-panel");
    expect(disabledInternalPanel?.textContent).not.toContain("Ouvrir le projet");
    expect(disabledInternalPanel?.textContent).not.toContain("Générer le lien");
    await click("Analytique", disabledInternalCard);
    expect(dialog().textContent).not.toContain("Aperçu");
    expect(dialog().textContent).not.toContain("Régénérer le lien");
    await act(async () => closeDialog());
  });

  it("lien spécifique : URL publique conservée, legacy régénérable, interne désactivé sans ouverture", async () => {
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    await render({
      ...readerCaps,
      initialLinks: [
        specifiqueProject,
        specifiqueLegacyProject,
        disabledInternalProject,
        internalProject,
      ],
      initialDrafts: [],
    });

    const specifiqueCard = cardByHeading(specifiqueProject.label);
    const specifiquePanel = specifiqueCard.querySelector(".action-menu-panel");
    expect(specifiquePanel?.querySelector(`a[href="${specifiqueProject.url}"]`)).not.toBeNull();
    expect(specifiquePanel?.querySelector(`a[href^="/assistants/"]`)).toBeNull();
    await click("Consulter", specifiqueCard);
    expect(dialog().textContent).toContain("Aperçu");
    await click("Aperçu", dialog());
    expect(openSpy).toHaveBeenCalledWith(specifiqueProject.url, "_blank", "noopener,noreferrer");
    await act(async () => closeDialog());

    const legacyCard = cardByHeading(specifiqueLegacyProject.label);
    const legacyPanel = legacyCard.querySelector(".action-menu-panel");
    expect(legacyPanel?.textContent).not.toContain("Générer le lien");
    expect(legacyPanel?.textContent).not.toContain("Ouvrir le projet");
    await click("Consulter", legacyCard);
    expect(dialog().textContent).not.toContain("Régénérer le lien");
    expect(dialog().textContent).not.toContain("Aperçu");
    await act(async () => closeDialog());

    await render({
      initialLinks: [specifiqueProject, specifiqueLegacyProject, disabledInternalProject],
    });
    const adminLegacyCard = cardByHeading(specifiqueLegacyProject.label);
    const adminLegacyPanel = adminLegacyCard.querySelector(".action-menu-panel");
    expect(adminLegacyPanel?.textContent).toContain("Générer le lien");
    await click("Analytique", adminLegacyCard);
    expect(dialog().textContent).toContain("Régénérer le lien");
    await act(async () => closeDialog());

    const adminSpecifiqueCard = cardByHeading(specifiqueProject.label);
    const adminSpecifiquePanel = adminSpecifiqueCard.querySelector(".action-menu-panel");
    expect(
      adminSpecifiquePanel?.querySelector(`a[href="${specifiqueProject.url}"]`),
    ).not.toBeNull();
    await click("Analytique", adminSpecifiqueCard);
    await click("Aperçu", dialog());
    expect(openSpy).toHaveBeenLastCalledWith(
      specifiqueProject.url,
      "_blank",
      "noopener,noreferrer",
    );
    await act(async () => closeDialog());

    const adminDisabledInternalCard = cardByHeading(disabledInternalProject.label);
    const adminDisabledInternalPanel =
      adminDisabledInternalCard.querySelector(".action-menu-panel");
    expect(adminDisabledInternalPanel?.textContent).not.toContain("Ouvrir le projet");
    expect(adminDisabledInternalPanel?.textContent).not.toContain("Générer le lien");
    await click("Analytique", adminDisabledInternalCard);
    expect(dialog().textContent).not.toContain("Aperçu");
    expect(dialog().textContent).not.toContain("Régénérer le lien");
    await act(async () => closeDialog());
  });
});
