import { type ChatbotMission, isChatbotMission } from "@/domain/entities/chatbot-information";
import { CHATBOT_STEPS, visibleChatbotStepIndices } from "./chatbot-steps";
import { type ProjectOrientation, parseProjectOrientation } from "./project-orientation";

type StepDetails = { title: string; sidebar: string; description: string };

/** Les indices restent des identifiants de sections v3, jamais des positions dans le parcours. */
const MONITORING_ORDER = [0, 2, 1, 4, 3, 5] as const;

const ADVANCED: StepDetails = {
  title: "Options avancées",
  sidebar: "IA et secours",
  description:
    "Conservez les réglages existants ou personnalisez les fonctions conversationnelles.",
};
const REVIEW: StepDetails = {
  title: "Vérifier le projet",
  sidebar: "Récapitulatif",
  description: "Vérifiez les réglages et les accès avant de créer le projet.",
};
const COLLECTION: StepDetails = {
  title: "Collecte de données",
  sidebar: "Fiches à renseigner",
  description: "Choisissez les fiches que l’assistant pourra renseigner.",
};
const PRESENTATION: StepDetails = {
  title: "Présentation et accès",
  sidebar: "Modèle visuel, accès",
  description: "Choisissez le modèle visuel et les personnes qui pourront accéder au projet.",
};

const ORIENTED_DETAILS: Record<ProjectOrientation, Record<number, StepDetails>> = {
  assistant: {
    0: {
      title: "Votre assistant",
      sidebar: "Identité et mission",
      description:
        "Définissez le rôle de votre assistant, puis les informations qu’il pourra utiliser.",
    },
    1: COLLECTION,
    2: {
      title: "Connaissances",
      sidebar: "Sources et contenus",
      description: "Sélectionnez les données et les champs que l’assistant pourra consulter.",
    },
    3: CHATBOT_STEPS[3],
    4: { ...PRESENTATION, title: "Diffusion et accès" },
    5: REVIEW,
  },
  website: {
    0: {
      title: "Votre site",
      sidebar: "Nom du projet",
      description: "Donnez un nom à votre site.",
    },
    1: COLLECTION,
    2: {
      title: "Alimentation IA",
      sidebar: "Sources de l’assistant",
      description: "Choisissez les sources et les contenus que l’assistant IA pourra consulter.",
    },
    3: {
      title: "Paramétrage IA",
      sidebar: "Cadrage de l’assistant",
      description:
        "Activez l’assistant IA si le template le permet, puis définissez son cadrage général.",
    },
    4: {
      ...PRESENTATION,
      title: "Template, identification et confidentialité",
    },
    5: REVIEW,
    6: {
      title: "Modèle LLM et secours",
      sidebar: "Modèles IA et repli",
      description: "Choisissez les modèles IA et le comportement de secours si l’IA ne répond pas.",
    },
    7: {
      title: "Restrictions et quotas",
      sidebar: "Limites d’usage",
      description: "Définissez les limites d’usage et l’expiration du projet.",
    },
  },
  "business-monitoring": {
    0: {
      title: "Votre espace de suivi",
      sidebar: "Nom du projet",
      description: "Donnez un nom à votre espace de suivi.",
    },
    1: COLLECTION,
    2: {
      title: "Données métier",
      sidebar: "Modèles et sources",
      description:
        "Sélectionnez les données autorisées pour l’assistant associé à votre espace de suivi.",
    },
    3: ADVANCED,
    4: { ...PRESENTATION, title: "Affichage et accès" },
    5: REVIEW,
  },
};

export function projectCreationStepDetails(
  orientation: ProjectOrientation | null,
  step: number,
): StepDetails {
  return (
    (orientation === null ? undefined : ORIENTED_DETAILS[orientation][step]) ??
    CHATBOT_STEPS[step] ??
    CHATBOT_STEPS[0]
  );
}

export type ProjectCreationAiOptions = {
  enabled?: boolean;
  supported?: boolean;
};

export function projectCreationStepIndices(
  orientation: ProjectOrientation | null,
  mission: ChatbotMission,
  ai: ProjectCreationAiOptions = {},
): number[] {
  const visible = visibleChatbotStepIndices(mission);
  if (orientation === "website") {
    if (ai.enabled === false || ai.supported === false) return [0, 4, 3];
    return [
      0,
      4,
      3,
      ...(visible.includes(2) ? [2] : []),
      ...(visible.includes(1) ? [1] : []),
      6,
      7,
    ];
  }
  const order = orientation === "business-monitoring" ? MONITORING_ORDER : visible;
  return order.filter((step) => visible.includes(step));
}

/** Pour le parcours orienté, la carte de brouillon affiche la position réelle, non l'identifiant. */
export function orientedDraftProgress(
  state: Record<string, unknown>,
): { current: number; total: number } | null {
  const orientation = parseProjectOrientation(state.projectOrientation);
  if (orientation === null) return null;
  const config = state.config;
  const mission =
    config !== null &&
    typeof config === "object" &&
    "mission" in config &&
    isChatbotMission(config.mission)
      ? config.mission
      : "inform";
  const steps = projectCreationStepIndices(orientation, mission, {
    enabled: state.aiEnabled !== false,
    supported: true,
  });
  const index = typeof state.step === "number" ? steps.indexOf(Math.trunc(state.step)) : -1;
  return { current: index < 0 ? 1 : index + 1, total: steps.length };
}
/** Un site vitrine n'exige une source que si une liaison dynamique la référence. */
export function requiresInformationSource(
  orientation: ProjectOrientation | null,
  mission: ChatbotMission,
  aiEnabled = false,
): boolean {
  if (orientation === "website") return aiEnabled && mission !== "collect";
  return mission !== "collect";
}
