/** Progress protocol v1. Labels and diagnostic identifiers are closed sets:
 * never put input, model output, IDs, exception messages or JSON paths here. */
export const progressLabels = {
  describe: "Enregistrement de votre demande",
  resume: "Reprise de l’analyse",
  read: "Lecture de la dernière étape enregistrée",
  answers: "Vérification de votre réponse",
  select: "Application de votre choix",
  "confirm-revision": "Vérification des décisions et des accès",
  compose: "Vérification du cadrage et du rendu choisis",
  resolve: "Préparation du récapitulatif",
  commit: "Vérification de votre confirmation finale",
  flow: "Parcours retrouvé ou enregistré",
  merge: "Vérification de la cohérence du choix avec les décisions précédentes",
  deferred: "Contrôle des questions restantes et des fonctions différées",
  confirmed: "Version du besoin confirmée et enregistrée",
  verifyCommit: "Relecture du projet associé au parcours",
  revision: "Version du besoin enregistrée",
  context: "Contexte préparé pour le modèle de langage",
  selected: "Rendu vérifié et contraintes de présentation préparées",
  proposed: "Besoin interprété et points à confirmer identifiés",
  proposedDraft: "Brouillon technique lisible",
  assembled: "Configuration portable assemblée, sans création",
  checked: "Bilan des fonctions et des décisions",
  visuals: "Comparaison des versions et des canaux avec le catalogue",
  models: "Recherche des modèles de fiches et des conflits de version",
  access: "Contrôle des accès, du profil et de la confidentialité",
  data: "Contrôle des sources, calculs et liaisons avec les écrans",
  limits: "Examen des capacités, du stockage et des dépendances externes",
  decisions: "Comparaison des choix avec les actions autorisées",
  targets: "Identification des ressources à créer ou à réutiliser",
  functional: "Vérification des règles métier et des vues sans exécuter les calculs",
  physical: "Vérification des fichiers et des dépendances techniques",
  review: "Plan calculé, aucune écriture à ce stade",
  receipt: "Confirmation du plan pour cette session",
  preflight: "Contrôle du plan et des fichiers avant écriture",
  upload: "Transfert des fichiers nécessaires",
  transaction: "Contrôle des droits et des doublons en transaction",
  materialize: "Enregistrement de la configuration et de ses ressources",
  journal: "Enregistrement de la création et de sa preuve de reprise",
  committed: "Transaction validée par PostgreSQL",
  rollback: "Annulation de la transaction demandée",
  replay: "Création déjà enregistrée, aucun doublon",
  inventory: "Lecture du catalogue autorisé",
  reuse: "Recherche du résultat déjà demandé, sans nouvel appel IA",
  analysis: "Analyse de votre demande par l’IA",
  interpretation: "Interprétation de votre réponse par l’IA",
  generation: "Préparation de la configuration par l’IA",
  received: "Réponse IA reçue",
  ai_failed: "L’appel IA a échoué",
  ai_uncertain: "Résultat IA incertain, consommation à vérifier",
  already_recorded: "Tentative déjà enregistrée, aucun nouvel envoi",
  framing: "Vérification de la proposition de l’IA",
  invalid_framing_output: "La proposition ne respecte pas le format du cadrage",
  invalid_json: "La réponse ne contient pas de document JSON lisible",
  catalog: "Recherche des modèles visuels compatibles",
  draft: "Vérification des champs proposés",
  resources: "Vérification des ressources et de leurs références",
  policies: "Application des décisions de profil, d’inscription et de propriété des données",
  parameters: "Validation des paramètres du rendu et application des valeurs par défaut",
  channels: "Préparation des accès par page ou widget et de la confidentialité",
  definitions: "Construction des modèles, versions, relations et sources",
  connections: "Préparation des vues et des liaisons avec le rendu",
  assembly: "Assemblage de la configuration du projet",
  bundle: "Validation du projet assemblé",
  coverage: "Contrôle des fonctions demandées",
  incomplete: "Certaines fonctions demandées ne sont pas couvertes",
  preview: "Vérification des dépendances du projet",
  save: "Enregistrement de la préparation",
  plan: "Contrôle des ressources, des droits et des choix",
  confirm: "Nouvelle vérification du plan avant création",
  write: "Création du projet inactif",
  choices: "Des choix restent à confirmer",
  ready: "Récapitulatif prêt à vérifier",
  created: "Projet enregistré, aucune activation demandée",
  done: "Étape terminée",
  blocked: "Préparation bloquée, consultez les points à corriger",
  stale: "Le parcours a changé. Rechargez la version actuelle.",
  interrupted: "Connexion interrompue. Rechargez le parcours pour vérifier son état.",
  failed: "Cette étape n’a pas abouti",
  invalid_generation: "Échec de génération déjà enregistré, détail indisponible",
  generation_json: "Impossible de lire la configuration JSON proposée",
  generation_draft: "Le brouillon contient des champs manquants ou invalides",
  generation_resources:
    "Les références du brouillon ne correspondent pas aux ressources utilisables",
  generation_assembly: "Impossible d’assembler la configuration proposée",
  generation_bundle: "Le projet assemblé ne respecte pas le contrat de projet",
  persist_uncertain: "Enregistrement incertain. Rechargez le parcours avant de continuer.",
} as const;
export type ProgressStage = keyof typeof progressLabels;
export type ProgressAction =
  | "describe"
  | "read"
  | "resume"
  | "answers"
  | "select"
  | "confirm-revision"
  | "compose"
  | "resolve"
  | "commit";
export const metricLabels = {
  templates: "modèles visuels",
  models: "modèles de fiches",
  views: "vues métier",
  knowledge: "connaissances",
  media: "médias",
  questions: "questions",
  deferred: "fonctions différées acceptées",
  hypotheses: "hypothèses",
  decisions: "décisions",
  intents: "intentions",
  params: "paramètres",
  contracts: "contrats de données",
  unbound: "liaisons à compléter",
  sources: "sources",
  bindings: "liaisons",
  attachments: "attachements",
  expected: "fonctions demandées",
  capabilities: "fonctions examinées",
  covered: "fonctions couvertes",
  gaps: "points bloquants",
  operations: "opérations prévues",
  choices: "choix transmis",
  reused: "ressources réutilisées",
  prompt: "tokens en entrée",
  output: "tokens en sortie",
};
export type ProgressDetail = {
  metrics?: Partial<Record<keyof typeof metricLabels, number>>;

  tone?: "step" | "ok" | "warning" | "error";
  attempt?: number;
  limit?: number;
  rule?: string;
  tokens?: number;
  quality?: "measured" | "estimated" | "unknown";
  attemptId?: string;
  occurredAt?: string;
};
export type ProgressObserver = (stage: ProgressStage, detail?: ProgressDetail) => void;
export type ProgressEvent = ProgressDetail & {
  stage: ProgressStage;
  seq: number;
  elapsedMs: number;
};
