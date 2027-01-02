import { describe, expect, it } from "vitest";
import {
  DECISION_GUIDANCE_CODES,
  decisionGuidanceFor,
  decisionGuidanceForCodes,
  decisionGuidanceMessage,
} from "@/application/use-cases/project-creation/decision-guidance";

const requiredCodes = [
  "decision.owner_requires_registered_page",
  "decision.registration_missing",
  "decision.profile_missing",
  "decision.profile_not_shared",
  "decision.ownership_missing",
  "decision.conflict",
  "decision.model_ref.unknown",
  "decision.profile_owner",
  "requirement.identification",
  "requirement.ownership",
  "requirement.registration",
  "requirement.profile",
  "requirement.profile_shared",
  "requirement.deferred_acceptance",
  "requirement.questions",
];

describe("T2 — guidance des décisions (messages utilisateur et actions structurées)", () => {
  it("couvre tous les codes fermés sans afficher de code technique", () => {
    expect(DECISION_GUIDANCE_CODES).toEqual(expect.arrayContaining(requiredCodes));
    for (const code of DECISION_GUIDANCE_CODES) {
      const guidance = decisionGuidanceFor(code);
      expect(guidance.code).toBe(code);
      expect(guidance.title.trim().length).toBeGreaterThan(0);
      expect(guidance.message.trim().length).toBeGreaterThan(0);
      expect(guidance.actions.length).toBeGreaterThan(0);
      const userText = [
        guidance.title,
        guidance.message,
        ...guidance.actions.map((action) => action.label),
      ].join(" ");
      expect(userText).not.toMatch(/\b(decision|requirement)\.[a-z_]/i);
      expect(userText).not.toContain("decision_");
      expect(userText).not.toContain("requirement_");
      for (const action of guidance.actions) {
        expect(action.code.trim().length).toBeGreaterThan(0);
        expect(action.label.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it("propose des actions explicites pour owner + page anonyme", () => {
    const guidance = decisionGuidanceFor("decision.owner_requires_registered_page");
    expect(guidance.actions.map((action) => action.label)).toEqual([
      "Garder le catalogue public (partagé)",
      "Créer un espace inscrit",
    ]);
    expect(decisionGuidanceMessage("decision.owner_requires_registered_page")).toContain(
      "catalogue public",
    );
    expect(decisionGuidanceMessage("decision.owner_requires_registered_page")).not.toContain(
      "decision.",
    );
  });

  it("retombe sur un message compréhensible pour un code inconnu", () => {
    const guidance = decisionGuidanceFor("code.inconnu");
    expect(guidance.code).toBe("generic");
    expect(guidance.title).not.toContain("code.");
    expect(guidance.actions.length).toBeGreaterThan(0);
    const fromCodes = decisionGuidanceForCodes(["code.inconnu", "decision.conflict"]);
    expect(fromCodes.code).toBe("decision.conflict");
  });
});
