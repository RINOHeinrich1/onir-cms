import { describe, expect, it } from "vitest";
import { parseAiEnabled, templateSupportsAi } from "@/application/use-cases/links/link-ai-support";
import { resolveLinkAiEnabled } from "@/domain/entities/chat";

describe("aiEnabled — contrat hôte (ADR-0210)", () => {
  it("résout les liens legacy comme IA activée et respecte false", () => {
    expect(resolveLinkAiEnabled({})).toBe(true);
    expect(resolveLinkAiEnabled({ aiEnabled: true })).toBe(true);
    expect(resolveLinkAiEnabled({ aiEnabled: false })).toBe(false);
  });

  it("parse strictement le booléen et refuse une valeur invalide", () => {
    expect(parseAiEnabled(undefined, false)).toBe(false);
    expect(parseAiEnabled(true, false)).toBe(true);
    expect(() => parseAiEnabled("false", true)).toThrow("Activation IA invalide");
  });

  it("n'expose l'IA que si ai_assistant ET messages sont déclarés", () => {
    expect(templateSupportsAi(undefined)).toBe(false);
    expect(templateSupportsAi({ supportedUsecase: ["website"], capabilities: ["messages"] })).toBe(
      false,
    );
    expect(
      templateSupportsAi({
        supportedUsecase: ["website", "ai_assistant"],
        capabilities: ["theme"],
      }),
    ).toBe(false);
    expect(
      templateSupportsAi({
        supportedUsecase: ["website", "ai_assistant"],
        capabilities: ["messages"],
      }),
    ).toBe(true);
  });
});
