import { describe, expect, it } from "vitest";
import {
  defaultChatbotDraftState,
  hydrateChatbotDraftState,
  serializeChatbotDraftState,
} from "@/components/links/chatbot-draft-state";
import { visibleChatbotStepIndices } from "@/components/links/chatbot-steps";
import {
  orientedDraftProgress,
  projectCreationStepDetails,
  projectCreationStepIndices,
  requiresInformationSource,
} from "@/components/links/project-creation-flow";
import { PROJECT_ORIENTATIONS } from "@/components/links/project-orientation";

describe("UI04 — sections stables, parcours distincts", () => {
  it("fait passer le site par template, IA optionnelle puis affichage", () => {
    expect(
      projectCreationStepIndices("website", "inform", { enabled: false, supported: false }),
    ).toEqual([0, 4, 3]);
    expect(
      projectCreationStepIndices("website", "inform", { enabled: true, supported: true }),
    ).toEqual([0, 4, 3, 2, 6, 7]);
    expect(
      projectCreationStepIndices("website", "collect", { enabled: true, supported: true }),
    ).toEqual([0, 4, 3, 1, 6, 7]);
    expect(
      projectCreationStepIndices("website", "hybrid", { enabled: true, supported: true }),
    ).toEqual([0, 4, 3, 2, 1, 6, 7]);
    expect(
      projectCreationStepIndices("website", "inform", { enabled: true, supported: false }),
    ).toEqual([0, 4, 3]);
    expect(projectCreationStepIndices("business-monitoring", "inform")).toEqual([0, 2, 4, 3, 5]);
    expect(projectCreationStepIndices("assistant", "inform")).toEqual([0, 2, 3, 4, 5]);
    expect(projectCreationStepDetails("website", 4).title).toBe(
      "Template, identification et confidentialité",
    );
    expect(projectCreationStepDetails("business-monitoring", 2).title).toBe("Données métier");
  });

  it("conserve exactement les sections métier et la validation de chaque mission", () => {
    for (const mission of ["inform", "collect", "hybrid"] as const) {
      const original = visibleChatbotStepIndices(mission);
      expect(projectCreationStepIndices(null, mission)).toEqual(original);
      for (const { id } of PROJECT_ORIENTATIONS) {
        const indices = projectCreationStepIndices(id, mission);
        expect(indices[0]).toBe(0);
        if (id === "website") {
          expect(indices).not.toContain(5);
        } else {
          expect([...indices].sort((a, b) => a - b)).toEqual(original);
          expect(indices.at(-1)).toBe(5);
        }
      }
    }
  });

  it("démarre un site en accès anonyme et conserve le contact par défaut ailleurs", () => {
    const website = defaultChatbotDraftState("conf-1", "website");
    expect(website.channels.page.identificationMode).toBe("anonymous");
    expect(website.projectOrientation).toBe("website");
    expect(website.aiEnabled).toBe(false);
    expect(defaultChatbotDraftState("conf-1", "assistant").aiEnabled).toBe(true);
    expect(defaultChatbotDraftState("conf-1", "assistant").channels.page.identificationMode).toBe(
      "contact",
    );
    expect(defaultChatbotDraftState("conf-1").channels.page.identificationMode).toBe("contact");
  });

  it("reprend les indices v3 comme identifiants et affiche la position réelle", () => {
    const draft = defaultChatbotDraftState("conf-1");
    draft.projectOrientation = "website";
    draft.step = 4;
    const serialized = serializeChatbotDraftState(draft);
    const hydrated = hydrateChatbotDraftState(serialized, defaultChatbotDraftState());
    expect(serialized.wizardVersion).toBe(3);
    expect(hydrated.step).toBe(4);
    expect(orientedDraftProgress({ ...serialized, aiEnabled: false })).toEqual({
      current: 2,
      total: 3,
    });
    expect(orientedDraftProgress(serialized)).toEqual({ current: 2, total: 6 });
    expect(
      orientedDraftProgress({ ...serialized, projectOrientation: "business-monitoring" }),
    ).toEqual({ current: 3, total: 5 });
    expect(orientedDraftProgress({ ...serialized, step: 6 })).toEqual({ current: 5, total: 6 });
    expect(orientedDraftProgress({ ...serialized, projectOrientation: null })).toBeNull();
  });

  it("n’exige pas de source d’information pour un site ni pour une collecte", () => {
    expect(requiresInformationSource("website", "inform")).toBe(false);
    expect(requiresInformationSource("website", "hybrid")).toBe(false);
    expect(requiresInformationSource("website", "inform", true)).toBe(true);
    expect(requiresInformationSource("website", "collect", true)).toBe(false);
    expect(requiresInformationSource("assistant", "collect")).toBe(false);
    expect(requiresInformationSource("assistant", "inform")).toBe(true);
    expect(requiresInformationSource("business-monitoring", "inform")).toBe(true);
    expect(requiresInformationSource(null, "collect")).toBe(false);
  });

  it("préserve profil, validation admin, 2FA et confidentialité explicitement vide", () => {
    const draft = defaultChatbotDraftState("conf-1");
    const legacy = serializeChatbotDraftState(draft);
    expect(legacy).not.toHaveProperty("profileModelId");
    expect(legacy).not.toHaveProperty("registrationTwoFactorRequired");
    expect(legacy).not.toHaveProperty("registrationRequiresApproval");
    const hydratedLegacy = hydrateChatbotDraftState(legacy, draft);
    expect(hydratedLegacy).toMatchObject({
      profileModelId: "",
      registrationTwoFactorRequired: false,
      registrationRequiresApproval: false,
    });
    draft.channels.page.identificationMode = "registered";
    draft.channels.page.confidentialiteId = "";
    draft.profileModelId = "profile-1";
    draft.registrationTwoFactorRequired = true;
    draft.registrationRequiresApproval = true;
    const serialized = serializeChatbotDraftState(draft);
    const restored = hydrateChatbotDraftState(serialized, defaultChatbotDraftState("conf-1"));
    expect(restored).toMatchObject({
      registrationTwoFactorRequired: true,
      registrationRequiresApproval: true,
      profileModelId: "profile-1",
      channels: { page: { identificationMode: "registered", confidentialiteId: "" } },
    });
    expect(serializeChatbotDraftState(restored)).toEqual(serialized);
  });
});
