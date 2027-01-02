import { TEMPLATE_CAPABILITIES } from "@/domain/entities/visual-template";
import type { ProjectFramingDraft } from "./brief-framing";

/** Seules les fonctions composables ont une obligation de couverture D3. */
export const PROJECT_BRIEF_CAPABILITIES = [
  "assistant",
  "public_chat",
  "website",
  "lead_capture",
  "data_collection",
  "business_models",
  "business_views",
  "activity_monitoring",
  "knowledge",
  "registered_users",
] as const;
export type ProjectBriefCapability = (typeof PROJECT_BRIEF_CAPABILITIES)[number];

export const CREATION_TEMPLATE_CAPABILITIES = TEMPLATE_CAPABILITIES.filter((c) => c !== "media");

const COLLECTION_CAPABILITY_ALIASES = new Set(["lead_capture", "data_collection"]);
export function isCollectionCapability(capability: string): boolean {
  return COLLECTION_CAPABILITY_ALIASES.has(capability);
}
export function canonicalCapability(capability: string): string {
  return capability === "lead_capture" ? "data_collection" : capability;
}
export function canonicalCapabilities(capabilities: readonly string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const capability of capabilities) {
    const canonical = canonicalCapability(capability);
    if (seen.has(canonical)) continue;
    seen.add(canonical);
    result.push(canonical);
  }
  return result;
}

export const CREATION_CAPABILITY_INSTRUCTIONS = `- Backoffice central ONIR-CMS : l'administration centrale des fiches et modèles par l'équipe autorisée ne nécessite ni compte visiteur public ni modèle owner. Un catalogue administré par l'entreprise reste shared et peut être affiché publiquement. Ne propose owner que sur demande explicite de données propres à chaque utilisateur, avec page registered, registration policy et profil shared cohérents. N'impose jamais owner + registered + profil par défaut pour un site public.
- Collecte : une seule intention fonctionnelle de collecte (canonique data_collection ; lead_capture est un alias legacy lisible). Choisis une seule fois le canal (formulaire visuel modelForm ou conversation messages avec assistant/public_chat) et les champs. Une collecte par conversation nécessite assistant ou public_chat et messages, sans modelForm. Un formulaire visuel explicitement demandé exige modelForm une seule fois. Ne demande jamais deux fois la collecte. Une simple source de l'assistant n'impose pas data. Pour afficher une vue dans le template, exige son contrat business_view ; le chat seul ne remplace jamais cette demande.
- Photos, logo, bannière : intentions de présentation, paramètres image du modèle visuel. Photos variables : champs image/file des fiches et contrat de données adapté. N'exige pas la capacité historique media. Ne promets ni génération ni fourniture des fichiers.
- Une source pour les réponses est un modèle de fiches. Réserve knowledge aux fonctions explicites du template qui l'exigent.
- Sur demande explicite uniquement, une validation de fiche de collecte partagée peut préparer un POST HTTPS JSON désactivé. Indique dans framing.transferModelRef la ref exacte du modèle de collecte shared à créer, jamais un profil ou une source en lecture seule. Prévois data_collection, une décision de propriété shared et un parcours de saisie. Le créateur choisira les champs et renseignera la destination hors conversation. Ne demande jamais de clé ni d’URL. Conserve cet engagement au recadrage sauf retrait explicite.
- Autres déclencheurs dans ce parcours, alertes sur seuil, notifications automatiques ou création de fichiers par IA : à mentionner dans unsupportedPromises si demandés, avec feasibility partial ou unsupported. Ne les inclus pas dans les fonctions prévues.`;

export const VISUAL_NOTE =
  "Les images seront à renseigner dans le modèle visuel ou les fiches. Aucun fichier ne sera généré.";
const deferred = {
  webhooks: {
    requested: "Envoi à un service externe (webhook)",
    reason: "La création assistée ne configure pas cet envoi.",
  },
  notifications: {
    requested: "Notifications automatiques",
    reason: "La création assistée ne configure pas ces notifications.",
  },
} as const;
export const PREVIOUS_BRIEF_CODES = ["media", "webhooks", "notifications"] as const;
export function needsCapabilityReview({ brief, framing }: ProjectFramingDraft): boolean {
  return (
    PREVIOUS_BRIEF_CODES.some((c) => brief.requestedCapabilities.includes(c)) ||
    framing.criteria.requiredCapabilities.includes("media")
  );
}

/** Adaptateur de données structurées uniquement. Limité aux propositions IA.
 * Une révision persistée passe par un nouveau brouillon et une reconfirmation. */
export function adaptCreationCapabilities(draft: ProjectFramingDraft): ProjectFramingDraft | null {
  if (!needsCapabilityReview(draft)) return draft;
  const { brief, framing } = draft;
  const requested = brief.requestedCapabilities;
  const requestedCapabilities = requested.filter(
    (c) => !PREVIOUS_BRIEF_CODES.some((old) => c === old),
  );
  const assumptions = [...framing.assumptions];
  const unsupportedPromises = [...framing.unsupportedPromises];
  const hasImages =
    requested.includes("media") || framing.criteria.requiredCapabilities.includes("media");
  if (hasImages && !assumptions.includes(VISUAL_NOTE)) assumptions.push(VISUAL_NOTE);
  for (const code of ["webhooks", "notifications"] as const) {
    if (!requested.includes(code)) continue;
    const entry = deferred[code];
    if (
      !unsupportedPromises.some(
        (p) => p.requested.toLocaleLowerCase("fr") === entry.requested.toLocaleLowerCase("fr"),
      )
    )
      unsupportedPromises.push(entry);
  }
  // Ne jamais tronquer une décision ou accepter une demande entièrement différée.
  if (assumptions.length > 8 || unsupportedPromises.length > 8) return null;
  const unsupported =
    framing.feasibility === "unsupported" ||
    (requestedCapabilities.length === 0 &&
      requested.some((c) => c === "webhooks" || c === "notifications") &&
      framing.resourceIntents.length === 0 &&
      !hasImages);
  return {
    brief: { ...brief, requestedCapabilities, orientation: unsupported ? null : brief.orientation },
    framing: {
      ...framing,
      assumptions,
      unsupportedPromises,
      orientations: unsupported ? [] : framing.orientations,
      feasibility: unsupported
        ? "unsupported"
        : unsupportedPromises.length
          ? "partial"
          : "supported",
      criteria: {
        ...framing.criteria,
        requiredCapabilities: framing.criteria.requiredCapabilities.filter((c) => c !== "media"),
      },
    },
  };
}
