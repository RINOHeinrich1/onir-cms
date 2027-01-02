// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ProjectCreationWizard } from "@/components/project-creation/ProjectCreationWizard";
import {
  appendGuidedTurn,
  matchesTemplate,
  presentationDraft,
  readRendering,
} from "@/domain/project-bundle/guided-creation";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
const template = {
  mode: "template" as const,
  publisherId: "onirtech",
  key: "garage",
  version: "1.0.0",
};
const params = [
  {
    key: "hero",
    type: "string" as const,
    label: "Titre",
    description: "",
    default: "Garage",
    maxLength: 20,
  },
];
it("L1 — limite les textes au schéma du modèle épinglé", () => {
  expect(readRendering({ ...template, organizationId: "B" })).toBeNull();
  expect(readRendering({ mode: "native", key: "fake" })).toBeNull();
  expect(matchesTemplate(template, { ...template, version: "2" })).toBe(false);
  for (const values of [
    { hero: 2 },
    { missing: "texte" },
    { hero: "x".repeat(21) },
    JSON.parse('{"__proto__":"pollution"}'),
  ])
    expect(presentationDraft(template, "Garage", "digest", params, values)).toBeNull();
  const chosen = presentationDraft(template, "Garage", "digest", params, { hero: "Garage Rino" });
  if (!chosen) throw new Error("Choix absent");
  const prior = { turns: [], presentation: chosen };
  const next = appendGuidedTurn(prior, "Que modifier ?", "Le téléphone");
  expect(prior.turns).toHaveLength(0);
  expect(next.presentation?.values.hero).toBe("Garage Rino");
  expect(next.turns).toHaveLength(1);
});
it("T2 — l'UI suit readiness.canConfirm, affiche l'action et l'applique de façon structurée", async () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const gap = {
    code: "decision.owner_requires_registered_page",
    actionCode: "decision.set_identification_mode",
    parameter: "page",
    legacyErrorCodes: ["decision.owner_requires_registered_page"],
  };
  const revision = {
    id: "rev-readiness",
    number: 1,
    status: "proposed",
    brief: { name: "Catalogue", objective: "Présenter", audience: "Public" },
    changes: [],
    framing: {
      feasibility: "supported",
      intentions: [],
      assumptions: [],
      unsupportedPromises: [],
      resourceIntents: [],
      decisions: [],
      criteria: { surface: "page", identificationMode: "anonymous" },
      openQuestions: [],
    },
    templateOptions: [],
    nativeRendering: { available: true },
  };
  const state = {
    request: "Catalogue public",
    status: "revision_ready",
    stateToken: "t-ready",
    flowId: "f",
    plan: null,
    composition: null,
    project: null,
    revision,
    readiness: {
      status: "contradiction",
      missing: [],
      contradictions: [gap],
      optional: [],
      openQuestions: 0,
      requiresDeferredAcceptance: false,
      canConfirm: false,
      canPrepare: false,
      next: gap,
      actions: [{ code: "decision.set_identification_mode", parameter: "page" }],
    },
  };
  const send = vi.fn(async (_url: unknown, _init: RequestInit) => Response.json(state));
  vi.stubGlobal("fetch", send);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  try {
    await act(async () =>
      root.render(createElement(ProjectCreationWizard, { initialFlowId: "f", guided: true })),
    );
    const confirm = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === "Prêt à vérifier" || b.textContent === "Confirmer le cadrage",
    );
    expect((confirm as HTMLButtonElement | undefined)?.disabled).toBe(true);
    const section = container.querySelector('[data-readiness-status="contradiction"]');
    expect(section?.textContent).toContain("À corriger");
    expect(section?.textContent).toContain("Catalogue public ou espace privé");
    const action = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === "Garder le catalogue public (partagé)",
    );
    if (!action) throw new Error("Action de guidance absente");
    await act(async () => action.click());
    const free = container.querySelector<HTMLTextAreaElement>("details textarea");
    expect(free?.value).toBe("Garder le catalogue public (partagé)");
    expect(send).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

it("L1 — une seule question, sept onglets sans requête et choix structuré", async () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const question = {
    id: "q1",
    question: "Qui utilise le service ?",
    why: "Visibilité",
    affects: "security",
    options: [{ id: "o1", label: "Mon équipe" }],
  };
  const revision = {
    id: "rev",
    number: 1,
    status: "proposed",
    brief: { name: "Garage", objective: "Informer", audience: "Clients" },
    changes: [],
    framing: {
      feasibility: "supported",
      intentions: [],
      assumptions: [],
      unsupportedPromises: [],
      resourceIntents: [],
      decisions: [],
      criteria: { surface: "page", identificationMode: "anonymous" },
      openQuestions: [question, { ...question, id: "q2", question: "Autre question ?" }],
    },
    templateOptions: [],
    nativeRendering: { available: true },
  };
  const base = {
    request: "Mon garage",
    status: "needs_clarification",
    stateToken: "t1",
    flowId: "f",
    plan: null,
    composition: null,
    project: null,
  };
  const send = vi.fn(async (_url: unknown, _init: RequestInit) =>
    Response.json({ ...base, revision }),
  );
  vi.stubGlobal("fetch", send);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  try {
    await act(async () =>
      root.render(createElement(ProjectCreationWizard, { initialFlowId: "f", guided: true })),
    );
    expect(container.querySelector(".guide-thread")?.textContent).toContain(question.question);
    expect(container.querySelector(".guide-thread")?.textContent).not.toContain("Autre question ?");
    const tabs = container.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    expect(tabs).toHaveLength(7);
    for (const tab of tabs) await act(async () => tab.click());
    expect(send).toHaveBeenCalledTimes(1);
    const choose = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === "Mon équipe",
    );
    if (!choose) throw new Error("Option absente");
    await act(async () => choose.click());
    expect(send.mock.calls[1]?.[0]).toBe("/api/project-creations/f/select");
    expect(JSON.parse(String(send.mock.calls[1]?.[1].body))).toEqual({
      expectedRevision: 1,
      expectedState: "t1",
      questionId: "q1",
      optionId: "o1",
    });
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
