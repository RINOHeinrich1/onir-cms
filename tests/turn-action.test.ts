import { describe, expect, it } from "vitest";
import { decideTurnAction } from "@/application/use-cases/visual-templates/agent-poc/turn-action";

describe("décision de tour", () => {
  it("répond sans toucher à la mission pour answer/analyze", () => {
    expect(
      decideTurnAction({ mode: "answer", missionStatus: "active", hasInteraction: false }),
    ).toBe("answer");
    expect(
      decideTurnAction({ mode: "analyze", missionStatus: "completed", hasInteraction: false }),
    ).toBe("answer");
  });

  it("continue une mission active", () => {
    expect(
      decideTurnAction({ mode: "execute", missionStatus: "active", hasInteraction: false }),
    ).toBe("continue_mission");
  });

  it("démarre une nouvelle mission après completed, paused ou cancelled", () => {
    for (const missionStatus of ["completed", "paused", "cancelled"] as const) {
      expect(decideTurnAction({ mode: "execute", missionStatus, hasInteraction: false })).toBe(
        "start_mission",
      );
    }
  });

  it("démarre une nouvelle mission si waiting_user est orphelin", () => {
    expect(
      decideTurnAction({ mode: "execute", missionStatus: "waiting_user", hasInteraction: false }),
    ).toBe("start_mission");
  });

  it("répond à une interaction réellement en attente", () => {
    expect(
      decideTurnAction({ mode: "execute", missionStatus: "waiting_user", hasInteraction: true }),
    ).toBe("answer_interaction");
  });

  it("ne réutilise pas une interaction stale d’une mission paused", () => {
    expect(
      decideTurnAction({ mode: "execute", missionStatus: "paused", hasInteraction: true }),
    ).toBe("start_mission");
  });
});
