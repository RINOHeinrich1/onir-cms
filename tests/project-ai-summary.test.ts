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
