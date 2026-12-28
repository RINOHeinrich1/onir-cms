import { ValidationError } from "@/application/errors";
import type { ConfidentialiteInput } from "@/domain/entities/confidentialite";
import { rejectKnownLocalResource } from "./export-presentation-assets";

export function privacyValue(value: ConfidentialiteInput): ConfidentialiteInput {
  return { titre: value.titre, texte: value.texte, lien: value.lien, actif: value.actif };
}
export function validPrivacyLink(value: string): boolean {
  if (value === "") return true;
  if (
    [...value].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) ||
    value.includes("\\")
  )
    return false;
  try {
    rejectKnownLocalResource(value);
    if (value.startsWith("/") && !value.startsWith("//")) return true;
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password;
  } catch (error) {
    if (error instanceof ValidationError || error instanceof TypeError) return false;
    throw error;
  }
}
