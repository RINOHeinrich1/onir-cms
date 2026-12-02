export type TurnMode = "answer" | "analyze" | "execute";

export type TurnMissionStatus = "active" | "waiting_user" | "paused" | "completed" | "cancelled";

export type TurnAction = "answer" | "start_mission" | "continue_mission" | "answer_interaction";

export function decideTurnAction(input: {
  mode: TurnMode;
  missionStatus: TurnMissionStatus;
  hasInteraction: boolean;
}): TurnAction {
  if (input.mode !== "execute") return "answer";
  if (
    input.missionStatus === "paused" ||
    input.missionStatus === "completed" ||
    input.missionStatus === "cancelled"
  ) {
    return "start_mission";
  }
  if (input.missionStatus === "waiting_user") {
    return input.hasInteraction ? "answer_interaction" : "start_mission";
  }
  return "continue_mission";
}
