/** Guidance de création uniquement : jamais un type de lien, un droit ou un contrat runtime. */
export const PROJECT_ORIENTATIONS = [
  {
    id: "assistant",
    label: "Assistant IA",
    description: "Répondre à vos clients ou aider votre équipe.",
    nameExample: "Ex. Assistant commercial",
    guidance: "Définissez le rôle de votre assistant, puis les informations qu’il pourra utiliser.",
  },
  {
    id: "website",
    label: "Site web dynamique",
    description: "Présenter votre entreprise, vos produits ou vos services.",
    nameExample: "Ex. Site de mon entreprise",
    guidance:
      "Préparez le contenu de votre site. Vous pourrez ensuite personnaliser son affichage.",
  },
  {
    id: "business-monitoring",
    label: "Suivi de l’activité",
    description: "Consulter vos données, indicateurs et tableaux de bord.",
    nameExample: "Ex. Suivi des ventes",
    guidance:
      "Identifiez les informations utiles à votre activité avant de configurer les données et les vues métier.",
  },
] as const;

export type ProjectOrientation = (typeof PROJECT_ORIENTATIONS)[number]["id"];

export function parseProjectOrientation(value: unknown): ProjectOrientation | null {
  return PROJECT_ORIENTATIONS.find((orientation) => orientation.id === value)?.id ?? null;
}

export function projectOrientationDetails(orientation: ProjectOrientation | null) {
  return PROJECT_ORIENTATIONS.find((entry) => entry.id === orientation) ?? null;
}

export function projectCreationHref(orientation: ProjectOrientation | null): string {
  return orientation === null ? "/liens/nouveau" : `/liens/nouveau?orientation=${orientation}`;
}
