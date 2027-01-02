import { ValidationError } from "@/application/errors";
import { LINK_PROJECT_ORIENTATIONS, type LinkProjectOrientation } from "@/domain/entities/chat";

export type ProjectOrientationFilter = LinkProjectOrientation | "unclassified";

export function parseProjectOrientationInput(value: unknown): LinkProjectOrientation | null {
  if (value === undefined || value === null) return null;
  if (
    typeof value === "string" &&
    (LINK_PROJECT_ORIENTATIONS as readonly string[]).includes(value)
  ) {
    return value as LinkProjectOrientation;
  }
  throw new ValidationError("Orientation projet invalide");
}

export function parseProjectOrientationFilter(value: unknown): ProjectOrientationFilter | null {
  if (value === "unclassified") return "unclassified";
  if (
    typeof value === "string" &&
    (LINK_PROJECT_ORIENTATIONS as readonly string[]).includes(value)
  ) {
    return value as LinkProjectOrientation;
  }
  return null;
}
