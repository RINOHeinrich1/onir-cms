// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatbotCreatePage } from "@/components/links/ChatbotCreatePage";
import {
  defaultChatbotDraftState,
  serializeChatbotDraftState,
} from "@/components/links/chatbot-draft-state";
import type { ProjectOrientation } from "@/components/links/project-orientation";
import type { ChatbotDraftRow, ChatbotFormOptions } from "@/components/links/types";
import { ToastProvider } from "@/components/ui/ToastProvider";

const navigation = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => navigation }));

const models = [
  {
    id: "profile-1",
    key: "profile",
    label: "Profil client",
    version: 1,
    description: "",
    fields: [],
  },
  {
    id: "products-1",
    key: "products",
    label: "Produits",
    version: 1,
    description: "",
    fields: [{ name: "nom", type: "text", label: "Nom", required: true }],
  },
];
const options: ChatbotFormOptions = {
  appUsers: [],
  confidentialites: [{ id: "conf-1", titre: "Politique" }],
  aiProviders: [],
  canAssignAi: true,
  visualTemplates: [
    {
      id: "website-template",
      key: "site",
      name: "Site boutique",
      versions: [
        {
          version: "1.0.0",
          params: [],
          shadowDom: "open",
          widget: null,
          disabled: false,
          healthStatus: "ok",
        },
      ],
    },
  ],
};
let container: HTMLDivElement;
let root: Root;
let requests: { url: string; method: string; body: Record<string, unknown> }[];
let saved: Record<string, unknown> | undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  navigation.push.mockClear();
  navigation.refresh.mockClear();
  requests = [];
  saved = undefined;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method === "GET") {
        if (url === "/api/fiches-collecte") return Response.json({ fiches: models });
        if (url === "/api/fiches") return Response.json({ fiches: [] });
        if (url === "/api/ai/clusters") return Response.json({ clusters: [] });
        throw new Error(`GET inattendu : ${url}`);
      }
      const body =
        init?.body === undefined ? {} : (JSON.parse(String(init.body)) as Record<string, unknown>);
      requests.push({ url, method, body });
      if (url.startsWith("/api/chatbot-drafts") && method !== "DELETE") {
        saved = body.state as Record<string, unknown>;
        return Response.json(
          { draft: { id: "draft-ui04" } },
          { status: method === "POST" ? 201 : 200 },
        );
      }
      if (url === "/api/links")
        return Response.json(
          { link: { id: "created-ui04" }, url: "https://example.test/l/test" },
          { status: 201 },
        );
      if (url === "/api/chatbot-drafts/draft-ui04" && method === "DELETE")
        return Response.json({ ok: true });
      throw new Error(`Requête inattendue : ${method} ${url}`);
    }),
  );
});
afterEach(async () => {
  try {
    await act(async () => root.unmount());
  } finally {
    container.remove();
    vi.unstubAllGlobals();
  }
});

async function render(
  orientation: ProjectOrientation | null,
  draft: ChatbotDraftRow | null = null,
) {
  await act(async () =>
    root.render(
      createElement(
        ToastProvider,
        null,
        createElement(ChatbotCreatePage, {
          options,
          initialOrientation: orientation,
          draft,
          key: draft?.id ?? orientation ?? "free",
        }),
      ),
    ),
  );
}
function heading() {
  return container.querySelector("h1")?.textContent;
}
function button(label: string, scope: ParentNode = container) {
  const node = Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).find(
    (item) => item.textContent?.trim() === label,
  );
  if (!node) throw new Error(`Bouton absent : ${label}`);
  return node;
}
async function click(label: string, scope: ParentNode = container) {
  await act(async () => button(label, scope).click());
}
async function fillName(value: string) {
  const node = container.querySelector<HTMLInputElement>('input[maxlength="120"]');
  if (!node) throw new Error("Nom absent");
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!setter) throw new Error("Setter absent");
  await act(async () => {
    setter.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function selectOption(label: string, option: string) {
  const owner = Array.from(container.querySelectorAll<HTMLElement>(".field")).find(
    (node) =>
      node.firstChild?.textContent?.trim() === label && node.querySelector(".sel-btn") !== null,
  );
  if (!owner) throw new Error(`Sélecteur absent : ${label}`);
  const trigger = owner.querySelector<HTMLButtonElement>(".sel-btn");
  if (!trigger) throw new Error("Trigger absent");
  await act(async () => trigger.click());
  const item = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]')).find(
    (node) => node.dataset.label === option,
  );
  if (!item) throw new Error(`Option absente : ${option}`);
  await act(async () => item.click());
}
async function check(label: string) {
  const owner = Array.from(container.querySelectorAll<HTMLLabelElement>("label")).find(
    (node) =>
      node.textContent?.includes(label) && node.querySelector("input[type=checkbox]") !== null,
  );
  const checkbox = owner?.querySelector<HTMLInputElement>("input[type=checkbox]");
  if (!checkbox) throw new Error(`Case absente : ${label}`);
  if (!checkbox.checked) await act(async () => checkbox.click());
}
function draftRow(state: Record<string, unknown>): ChatbotDraftRow {
  return {
    id: "draft-ui04",
    organizationId: "org",
    createdBy: "admin",
    createdByLabel: "Admin",
    label: "Projet UI04",
    state,
    createdAt: "2026-12-26T12:00:00Z",
    updatedAt: "2026-12-26T12:00:00Z",
  };
}

describe("UI04 — vrais formulaires React, réseau simulé", () => {
  it("site : accès réel, profil et 2FA sauvegardés, validation des données, création puis studio", async () => {
    await render("website");
    expect(heading()).toBe("Votre site");
    expect(container.querySelector<HTMLDetailsElement>(".project-advanced")?.open).toBe(false);
    await click("Suivant");
    expect(heading()).toBe("Votre site");
    expect(container.textContent).toContain("Le nom du projet est obligatoire.");
    await fillName("Site boutique");
    await click("Suivant");
    expect(heading()).toBe("Présentation et accès");
    expect(container.querySelector(".chatbot-page-eyebrow")?.textContent).toContain(
      "Étape 2 sur 5",
    );
    await selectOption("Modèle visuel", "Site boutique (1.0.0)");
    await selectOption("Identification", "Utilisateur inscrit");
    await click("Suivant");
    expect(heading()).toBe("Présentation et accès");
    expect(container.textContent).toContain("Choisissez un modèle de fiches de profil");
    await selectOption("Modèle de fiches de profil", "Profil client (v1)");
    await check("Validation par un administrateur requise");
    await check("2FA obligatoire par email");
    await selectOption("Confidentialité", "— Aucune —");
    await click("Retour");
    expect(heading()).toBe("Votre site");
    await click("Annuler");
    expect(saved).toMatchObject({
      projectOrientation: "website",
      registrationRequiresApproval: true,
      registrationTwoFactorRequired: true,
      profileModelId: "profile-1",
      channels: {
        page: {
          identificationMode: "registered",
          visualTemplate: "website-template@1.0.0",
          confidentialiteId: "",
        },
      },
    });
    if (!saved) throw new Error("Brouillon non sauvegardé");
    await render(null, draftRow({ ...saved, step: 4 }));
    expect(heading()).toBe("Présentation et accès");
    expect(container.textContent).toContain("Profil client (v1)");
    const policy = Array.from(container.querySelectorAll<HTMLLabelElement>("label")).find((node) =>
      node.textContent?.includes("2FA obligatoire par email"),
    );
    expect(policy?.querySelector<HTMLInputElement>("input")?.checked).toBe(true);
    await click("Suivant");
    expect(heading()).toBe("Contenus et données");
    await click("Suivant");
    expect(heading()).toBe("Contenus et données");
    expect(container.textContent).toContain("Activez au moins une source d’information");
    await check("Produits");
    await click("Suivant");
    expect(heading()).toBe("Options avancées");
    expect(container.querySelector<HTMLDetailsElement>(".project-advanced")?.open).toBe(false);
    await click("Suivant");
    expect(heading()).toBe("Vérifier le projet");
    expect(container.textContent).toContain("Site boutique (1.0.0)");
    expect(container.textContent).toContain("2FA obligatoire");
    expect(requests.filter((entry) => entry.url === "/api/links")).toHaveLength(0);
    await click("Créer le projet");
    const creation = requests.filter((entry) => entry.url === "/api/links");
    expect(creation).toHaveLength(1);
    expect(creation[0]?.body).toMatchObject({
      label: "Site boutique",
      registrationTwoFactorRequired: true,
      registrationRequiresApproval: true,
      profileModelId: "profile-1",
      channels: {
        page: {
          identificationMode: "registered",
          visualTemplateId: "website-template",
          visualTemplateVersion: "1.0.0",
          confidentialiteId: null,
        },
      },
    });
    expect(creation[0]?.body).not.toHaveProperty("projectOrientation");
    expect(navigation.push).toHaveBeenLastCalledWith("/liens/created-ui04/apercu");
  });

  it("suivi et assistant gardent les données en priorité ; le parcours libre reste original", async () => {
    for (const [orientation, first, next] of [
      ["business-monitoring", "Votre espace de suivi", "Données métier"],
      ["assistant", "Votre assistant", "Connaissances"],
      [null, "Cadrage", "Alimentation"],
    ] as const) {
      await render(orientation);
      expect(heading()).toBe(first);
      await fillName("Projet");
      await click("Suivant");
      expect(heading()).toBe(next);
      expect(container.querySelector('[aria-current="step"]')?.textContent).toContain(next);
      await click("Retour");
      expect(heading()).toBe(first);
      await click("Annuler");
    }
  });

  it("ne transmet pas un profil ou une politique d'inscription lorsque l'accès est explicitement anonyme", async () => {
    const draft = defaultChatbotDraftState();
    draft.projectOrientation = "website";
    draft.step = 4;
    draft.label = "Site public";
    draft.channels.page.identificationMode = "registered";
    draft.registrationTwoFactorRequired = true;
    draft.registrationRequiresApproval = true;
    draft.profileModelId = "profile-1";
    draft.config.dataSources = {
      models: { products: { enabled: true, mode: "all", ficheIds: [] } },
    };
    await render(null, draftRow(serializeChatbotDraftState(draft)));
    await selectOption("Identification", "Anonyme");
    await act(async () => {
      const review = Array.from(
        container.querySelectorAll<HTMLButtonElement>(".chatbot-step"),
      ).find((node) => node.textContent?.includes("Vérifier le projet"));
      if (!review) throw new Error("Validation absente");
      review.click();
    });
    expect(heading()).toBe("Vérifier le projet");
    await click("Créer le projet");
    expect(requests.find((entry) => entry.url === "/api/links")?.body).toMatchObject({
      registrationRequiresApproval: false,
      registrationTwoFactorRequired: false,
      profileModelId: null,
      channels: { page: { identificationMode: "anonymous" } },
    });
  });

  it("refuse un widget sans modèle compatible et permet de le désactiver sans élargir l'accès", async () => {
    const draft = defaultChatbotDraftState();
    draft.projectOrientation = "business-monitoring";
    draft.step = 4;
    draft.label = "Suivi";
    await render(null, draftRow(serializeChatbotDraftState(draft)));
    await check("Widget intégrable");
    await click("Suivant");
    expect(heading()).toBe("Affichage et accès");
    expect(container.textContent).toContain(
      "Choisissez un modèle visuel compatible avec le widget",
    );
    const widget = Array.from(container.querySelectorAll<HTMLLabelElement>("label"))
      .find(
        (node) =>
          node.textContent?.includes("Widget intégrable") &&
          node.querySelector("input[type=checkbox]") !== null,
      )
      ?.querySelector<HTMLInputElement>("input");
    if (!widget) throw new Error("Canal widget absent");
    await act(async () => widget.click());
    await selectOption("Identification", "Interne ONIR-CMS");
    expect(widget.disabled).toBe(true);
    expect(widget.checked).toBe(false);
    await click("Suivant");
    expect(heading()).toBe("Options avancées");
  });

  it("une reprise à la validation ne contourne pas une section invalide", async () => {
    const draft = defaultChatbotDraftState();
    draft.projectOrientation = "website";
    draft.step = 5;
    draft.label = "Site incomplet";
    draft.channels.page.identificationMode = "registered";
    await render(null, draftRow(serializeChatbotDraftState(draft)));
    expect(heading()).toBe("Vérifier le projet");
    await click("Créer le projet");
    expect(heading()).toBe("Présentation et accès");
    expect(container.textContent).toContain("Choisissez un modèle de fiches de profil");
    expect(requests.filter((entry) => entry.url === "/api/links")).toHaveLength(0);
  });
});
