# ADR-0207 — Constructeur progressif unifié et enrichissement des créations de projets ONIR-CMS

- **Statut** : Proposé
- **Date** : 2027-01-02
- **Périmètre** : création de projets assistée par IA sur `/projets/nouveau` et reprise du constructeur progressif existant
- **Complète / remplace la trajectoire d’implémentation** : [ADR-0206](./0206-creation-conversationnelle-progressive.md), en conservant [ADR-0198](./0198-composition-creation-projets-ia.md) et le contrat `onir.project-bundle` v1
- **Décisions liées** : ADR-0199 et ADR-0200 (pagination/regroupement templates), ADR-0201 à ADR-0204 (autocorrection, réessais, niveaux d’effort), ADR-0193 à ADR-0196 (vues métier, paramètres runtime, filtres, propriété des fiches)

## 1. Constat et raison d’être

Deux moteurs de création coexistent aujourd’hui :

1. **L’ancien constructeur de chatbot par IA**, progressif et éprouvé (`ChatbotBuilderDialog`,
   `chatbot-builder`, `manage-chatbot-builder`, `parse-build-turn`), avec brief serveur,
   session persistante, patchs structurés par tour, prérequis manquants et prochaine
   question unique. Il ne sait créer qu’un chatbot et ignore les autres composants du
   produit.
2. **Le nouveau parcours `/projets/nouveau`**, enrichi par ADR-0198 puis L1–L4/V1
   (templates, liaisons dynamiques, vues métier, monitoring, transmission, décisions
   canoniques, readiness, historique), mais toujours adossé à un **cadrage global puis
   une génération globale du ProjectSpec**, avec des éditeurs spécialisés greffés autour.

Le résultat est une expérience hybride : l’interface paraît progressive, mais le moteur
continue de produire le cadrage et la spécification en bloc, avec deux chemins parallèles
et des composants métier qui ne sont pas réellement pilotés par le dialogue. Les briques
L1–L4 et V1 ne sont pas à jeter : elles constituent une grande partie des composants à
exposer dans un moteur progressif unique, mais leur point d’intégration est à corriger.

## 2. Décision d’architecture

### 2.1 Un seul constructeur progressif, généralisé du constructeur chatbot

Reprendre le modèle de l’ancien constructeur de chatbot et le généraliser à tous les
projets ONIR-CMS :

- **Brief/session de construction serveur** : `ProjectBuildBrief` / `ProjectBuildSession`
  (généralisation de `ChatbotBuildBrief` / `ChatbotBuildSession`), persistant et
  versionné, contenant l’intention, les décisions structurées et la configuration
  partielle des composants ;
- **Tours conversationnels en patchs structurés** : chaque réponse libre est interprétée
  par le LLM en opérations typées ciblées ; chaque choix structuré applique directement
  ses décisions sans appel IA ;
- **Prérequis calculés côté serveur** : le domaine détermine les paramètres manquants,
  les contradictions et la **prochaine information indispensable unique** ; le LLM
  formule la question et interprète la réponse, mais ne décide ni de la complétude, ni
  de la validité, ni des droits ;
- **Conservation des décisions** : une modification ciblée n’efface jamais les composants
  et choix déjà valides, sauf demande explicite et recalcul des dépendances ;
- **Composition déterministe finale** : le brouillon complet est assemblé par les
  validateurs, compileurs et assembleurs natifs existants en `ProjectSpec`, puis en
  `onir.project-bundle` v1. Le LLM n’est pas le générateur obligatoire de chaque
  modification de composant.

### 2.2 Responsabilités respectives

| Acteur | Rôle autoritaire |
|---|---|
| LLM | Comprendre le langage naturel, proposer, interpréter, dialoguer, formuler une question ou un patch candidat |
| Domaine / serveur | Valider les structures, calculer les dépendances et la complétude, appliquer les décisions, contrôler les droits et l’isolation |
| Compilateurs et assembleurs natifs | Compiler les liaisons, vues, templates, assets et produire le `ProjectSpec` portable |
| Pipeline existant | Résolution, confirmation liée au plan, idempotence, provisioning et compensation |

**Aucune interprétation heuristique d’intention utilisateur** (regex, listes de mots-clés,
conditions textuelles, correspondance approximative de libellés) n’est autorisée côté
serveur. Le serveur contrôle des décisions structurées et des contrats natifs.

### 2.3 Un seul modèle de données de brouillon

Le brouillon de construction est la source de vérité unique. Les représentations
existantes (révisions de cadrage, décisions canoniques, état readiness, brouillon de
ProjectSpec, provenance guidée) deviennent des vues ou projections de ce brouillon,
sans en créer un parallèle. Les concessions et décisions confirmées sont traçables avec
leur origine et leur validation. Les anciennes sessions chatbot, révisions et imports
restent lisibles via adaptateurs ; aucune migration forcée n’est imposée.

## 3. Objectifs d’enrichissement ONIR-CMS

Le constructeur progressif doit couvrir les trois orientations commerciales, qui restent
trois usages du même socle et peuvent se combiner dans un même projet.

### 3.1 Site et application dynamique

- Présentation : rendu natif ou template visuel choisi dans le catalogue (identité
  exacte éditeur/clé/version + empreinte), paramètres statiques et images, aperçu des
  usages et limites ;
- Contenus dynamiques : modèles de fiches, champs, statuts, relations et sources ;
  **data binding** `fiche_model` vers les contrats exacts du template, avec mots-clés
  de collection déduits uniquement par les compileurs natifs ;
- Vues métier : vues DSL, métriques, paramètres runtime et filtres, visualisations
  déclaratives, surfaces page/widget/chat selon les contrats du template ;
- Collecte : formulaire natif (`modelForm`) ou collecte conversationnelle (`messages`),
  destination explicite (`data_collection`, alias legacy `lead_capture`), champs
  sélectionnés, protections de validation ;
- Assets : images de présentation, paramètres template et `fiche_resource` selon les
  permissions et le mode de transport autorisé.

### 3.2 Assistant IA

- Choix du rendu : assistant natif sans template ou template compatible, widget selon
  la surface ;
- Mission (`inform`, `collect`, `hybride`), comportement, ton, langue, garde-fous,
  fallback et instructions ;
- Sources : modèles de fiches partagés, sources de connaissances, médias historiques
  lisibles via adaptateurs, restriction explicite des champs exposés ;
- Identification et accès : `anonymous`, `contact`, `otp`, `internal`, `registered`,
  avec politique d’inscription, approbation, 2FA et modèle de profil partagé ;
- Exploitation éventuelle de vues métier et de la collecte conversationnelle dans les
  canaux autorisés.

### 3.3 Suivi et exploitation intelligente

- Définition d’indicateurs à partir des modèles de fiches et vues métier (total,
  moyenne, min/max, filtres runtime, période, groupement), sans exposer de données
  privées au LLM ;
- Visualisations déclaratives et surfaces de consultation (page, widget, chat) ;
- Ajustements structurés des calculs, filtres exposés et titres/questions, sans
  régénération globale ni nouvel appel IA ;
- Automatisations réellement prises en charge : transmission après validation de fiche
  (`fiche.validated`), champs explicitement choisis, destination HTTPS fournie hors
  conversation, secret séparé, webhook créé désactivé ; alertes/seuils/notifications
  non pris en charge restent des promesses différées explicites ;
- Politiques de propriété des fiches (`shared` / `owner`) et isolation par utilisateur
  selon le besoin réel.

### 3.4 Templates et personnalisation par produit

- Sélection dans le catalogue avec pagination/curseur et regroupement des versions
  (ADR-0199/0200), distinction installé / installable / connu / incompatible ;
- Version exacte épinglée, manifeste et empreinte conservés, paramètres déclarés
  validés ; installation ou package explicite uniquement, jamais implicite ;
- Personnalisation de l’expérience selon l’orientation et le canal : paramètres
  statiques, textes, images, contrats de données et contrats de vues métier ;
- Changement de template compatible : conservation des modèles, sources, collecte et
  protections si les contrats correspondent ; sinon refus motivé et conservation de la
  préparation précédente ;
- Aucun transfert automatique entre des contrats de sens différent, aucune activation
  implicite.

### 3.5 Identification, sécurité et propriété

- Modes d’identification par surface (`page`, `widget`) : `anonymous`, `contact`,
  `otp`, `internal`, `registered` ;
- `registered` exige une politique d’inscription (approbation, 2FA) et un modèle de
  profil `shared` ; il n’impose pas `owner` à tous les modèles ;
- `owner` est un paramétrage **par modèle de fiches** (fiches propres à chaque
  utilisateur) et implique `registered` + inscription + profil `shared` ;
- `shared` pour les catalogues administrés par l’entreprise dans le backoffice central
  ONIR-CMS, accessible publiquement sans comptes visiteurs inutiles ;
- RLS, isolation tenant, permissions natives, secrets séparés et protections
  `registered`/`owner`/2FA conservés à toutes les étapes.

## 4. Réutilisation des acquis et retrait des doublons

| Acquis | Traitement cible |
|---|---|
| `ChatbotBuilderDialog`, `chatbot-builder.ts`, `parse-build-turn.ts`, sessions API | Base du moteur progressif généralisé ; le parcours chatbot historique devient un adaptateur du constructeur unifié |
| Templates, pagination ADR-0199/0200, catalogue et packages | Réutilisés dans l’étape Présentation du constructeur |
| L1 (présentation guidée, textes statiques) | Réutilisé comme éditeur de présentation du brouillon |
| L2 (liaisons dynamiques, déductions de collection, reprise) | Réutilisé comme éditeur/compileur de composants dynamiques |
| L3 (monitoring, transmission) | Réutilisé comme éditeur de suivi/automatisation |
| L4 (journal, reprise, portabilité) | Réutilisé pour l’observabilité et la reprise du brouillon |
| T1/T2/T4/V1 (décisions canoniques, readiness, guidance, collecte unifiée) | Intégrés au référentiel de prérequis et à la source de vérité du constructeur |
| `ProjectSpec`, parseurs, compileurs, résolution et commit | Conservés comme couche déterministe de sortie ; pas de nouveau format ni de second pipeline |

Après parité démontrée avec les parcours existants, les interfaces et chemins parallèles
devenus redondants sont retirés ou deviennent des redirections/adaptateurs legacy. Aucun
composant métier natif n’est reconstruit.

## 5. Limites de périmètre

- Ne pas créer un second moteur de provisioning, un second DSL, un nouveau système de
  permissions ou un nouveau format d’échange ; `onir.project-bundle` v1 reste le contrat
  commun à l’import/export.
- Ne pas faire du LLM un moteur de complétude ou de sécurité ; aucune heuristique
  sémantique côté serveur.
- Ne pas imposer de migration SQL ou de réécriture des sessions/révisions historiques.
- Les promesses non prises en charge restent explicitement différées ou refusées.
- La recette fonctionnelle, esthétique et UX finale reste réservée au responsable produit.

## 6. Conséquences attendues

- Une expérience réellement progressive : l’utilisateur ne recommence pas son cadrage
  lorsqu’il précise un composant, et les choix déjà confirmés sont conservés.
- Moins de consommation IA : les choix structurés et ajustements de composants sont
  déterministes ; le LLM intervient pour comprendre et proposer, non pour régénérer tout
  le projet à chaque modification.
- Une compréhension métier homogène pour les trois orientations et leurs hybrides,
  avec templates personnalisables, data binding, vues métier, identification et
  protection des données adaptés au besoin.
- Un seul chemin de vérité pour l’utilisateur, le serveur, les templates et les
  compileurs natifs, avec compatibilité conservée pour l’existant.
