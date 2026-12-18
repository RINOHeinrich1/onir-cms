/** Génère un titre court à partir de la demande utilisateur. */
export function deriveBusinessViewTitle(question: string, maxLength = 80): string {
  const normalized = question
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[?!.]+$/u, "");
  if (normalized === "") return "Nouvelle vue métier";
  const text =
    normalized.length > maxLength
      ? `${normalized.slice(0, maxLength).replace(/\s+\S*$/u, "")}…`
      : normalized;
  return text.charAt(0).toUpperCase() + text.slice(1);
}
