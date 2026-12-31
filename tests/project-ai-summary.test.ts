// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ProjectCreationWizard } from "@/components/project-creation/ProjectCreationWizard";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

it("site sans fiches : passe au récapitulatif, attend la confirmation et ne crée rien à la reprise", async () => {
  const div = document.createElement("div");
  document.body.appendChild(div);
  const root = createRoot(div);
  const template = { key: "garage", version: "1.0.0", publisherId: "onirtech" };
  const request = vi.fn(async () =>
    Response.json({
      flowId: "flow",
      stateToken: "current",
      request: "Site de mécanicien",
      useExistingResources: false,
      status: "plan_ready",
      revision: {
        status: "confirmed",
        number: 1,
        brief: { name: "Garage", audience: "clients", objective: "site" },
        changes: [],
        framing: {
          intentions: [],
          assumptions: [],
          openQuestions: [],
          unsupportedPromises: [],
          criteria: { surface: "page", identificationMode: "anonymous" },
        },
        templateOptions: [{ ...template, selectable: true, name: "Garage", state: "Installé" }],
        nativeRendering: { available: false },
      },
      composition: {
        ready: true,
        rendering: "template",
        template,
        resources: { models: [], reusedModels: [], views: [] },
        blockers: [],
      },
      plan: {
        status: "plan_ready",
        choices: [],
        summary: [
          "Modèle visuel · Garage (1.0.0)",
          "Réponses IA selon les réglages de votre organisation",
        ],
      },
      project: null,
    }),
  );
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  try {
    await act(async () =>
      root.render(createElement(ProjectCreationWizard, { initialFlowId: "flow" })),
    );
    const summary = div.querySelector('[aria-labelledby="project-ai-summary-title"]');
    expect(summary?.textContent).toContain("Récapitulatif final");
    expect(summary?.textContent).toContain("Garage (1.0.0)");
    expect(summary?.textContent).not.toMatch(
      /Choix restants|Valider ces choix|Ressources prévues|legacy_sources|response_ai|template-main/,
    );
    const submit = Array.from(div.querySelectorAll("button")).find(
      (b) => b.textContent === "Confirmer et créer le projet",
    );
    expect(submit?.disabled).toBe(true);
    await act(async () => summary?.querySelector<HTMLInputElement>("input")?.click());
    expect(submit?.disabled).toBe(false);
    expect(request).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    div.remove();
    vi.unstubAllGlobals();
  }
});

it("ancien site bloqué : l’actualisation ramène à la confirmation sans recomposer le projet", async () => {
  const div = document.createElement("div");
  document.body.appendChild(div);
  const root = createRoot(div);
  const states = (before: boolean) => ({
    flowId: "flow",
    stateToken: before ? "before" : "after",
    status: before ? "composed" : "revision_ready",
    request: "Barres protéinées",
    useExistingResources: false,
    revision: {
      id: before ? "a" : "b",
      number: before ? 1 : 2,
      status: before ? "confirmed" : "proposed",
      reviewCapabilities: before,
      brief: {
        name: "Nutrition",
        audience: "Clients",
        objective: "site",
        requestedCapabilities: before ? ["website", "media"] : ["website"],
      },
      changes: [],
      templateOptions: [],
      nativeRendering: { available: false },
      framing: {
        intentions: [],
        assumptions: [],
        resourceIntents: [],
        decisions: [],
        openQuestions: [],
        feasibility: "partial",
        unsupportedPromises: [{ requested: "Paiement intégré", reason: "Différé" }],
        criteria: {
          surface: "page",
          identificationMode: "anonymous",
          requiredCapabilities: [],
          requiredContracts: [],
        },
      },
    },
    composition: before
      ? {
          ready: false,
          rendering: "template",
          template: { key: "nutrition", version: "1.0.0", publisherId: "onirtech" },
          resources: { models: [], reusedModels: [], views: [] },
          blockers: ["capability_not_covered"],
        }
      : null,
    plan: null,
    project: null,
  });
  const request = vi.fn(async (url: string, _init: RequestInit) =>
    Response.json(states(!url.endsWith("/select"))),
  );
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  try {
    await act(async () =>
      root.render(createElement(ProjectCreationWizard, { initialFlowId: "flow" })),
    );
    const button = (name: string) =>
      Array.from(div.querySelectorAll("button")).find((b) => b.textContent === name);
    expect(div.textContent).toContain("Aucun fichier ne sera généré");
    expect(div.querySelector('[aria-labelledby="project-ai-rendering-title"]')).toBeNull();
    await act(async () => button("Actualiser mon cadrage")?.click());
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1]?.[0]).toBe("/api/project-creations/flow/select");
    expect(JSON.parse(String(request.mock.calls[1]?.[1].body))).toEqual({
      reviewCapabilities: true,
      expectedRevision: 1,
      expectedState: "before",
    });
    expect(button("Confirmer le cadrage")?.disabled).toBe(true);
    expect(div.textContent).toContain("Paiement intégré");
    await act(async () =>
      div
        .querySelector<HTMLInputElement>('[aria-labelledby="project-ai-confirm-title"] input')
        ?.click(),
    );
    expect(button("Confirmer le cadrage")?.disabled).toBe(false);
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => root.unmount());
    div.remove();
    vi.unstubAllGlobals();
  }
});
