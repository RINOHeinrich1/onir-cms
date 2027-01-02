# ADR-0210 — Création manuelle d’un site : IA optionnelle, template site-only et priorité aux paramètres d’affichage

- **Statut** : Proposé
- **Date** : 2027-01-02
- **Complète** : [ADR-0208](./0208-defauts-creation-manuelle-site-anonyme-sources.md) et [ADR-0209](./0209-supported-usecase-templates-creation-manuelle.md)
- **Portée** : création manuelle d’un site (`/liens/nouveau?orientation=website`) et parcours d’édition immédiatement post-création
- **Hors périmètre** : création par IA (`/projets/nouveau`, `project-creation`, `frame-project-brief`, `template-recommendations`) et modification d’un projet existant hors du studio d’affichage

## Contexte

Le parcours manuel actuel reste hérité du chatbot : `projectCreationStepIndices("website", ...)`
conserve des étapes et validations pensées pour un assistant IA, alors qu’un site peut
être entièrement statique ou simplement dynamique par ses templates et mappings de données.

Trois constats guident la décision :

1. Un site n’a pas nécessairement besoin d’un assistant IA, de sources conversationnelles,
   d’un fournisseur/modèle IA ou de quotas IA. Le rendre obligatoire dégrade la création
   et contredit le besoin d’un site vitrine simple.
2. Les paramètres d’affichage du template et les mappings dynamiques (`fiche_model`,
   `business_view`) sont le cœur de la personnalisation d’un site. Ils doivent être la
   priorité après le choix du template, et non une conséquence secondaire des étapes IA.
3. Un template peut être **site-only** : par exemple une landing page de portfolio avec
   `supportedUsecase: ["website"]`, sans capacité `messages` ni aucune interface IA.
   `supportedUsecase` reste descriptif et ne prouve jamais la capacité runtime.

## Décision

### 1. L’IA est optionnelle et désactivée par défaut pour un site

- Une création avec `orientation=website` démarre avec les fonctionnalités IA **désactivées**.
- Aucun fournisseur IA, modèle IA, mission, source conversationnelle, quota IA ni étape de
  configuration IA n’est requis pour créer ou activer un site lorsque l’IA est désactivée.
- Les fonctionnalités IA ne sont proposées que si **les deux conditions** sont réunies :
  1. le template déclare `ai_assistant` dans `supportedUsecase` ;
  2. le template possède la capacité runtime requise pour l’assistant (`messages` et/ou
     surface assistant déclarée), contrôlée par les contrats natifs.
- Si ces conditions ne sont pas réunies, aucun interrupteur IA, aucune étape IA et aucune
  configuration de sources/quotas IA ne sont affichés pour le site.
- Lorsque l’IA est disponible, un interrupteur explicite « Fonctionnalités IA » est proposé,
  **désactivé par défaut**. S’il est activé, les réglages IA existants (mission,
  comportement, sources, IA assignée, quotas) sont présentés ; s’il reste désactivé, toutes
  ces étapes et validations sont ignorées.
- L’absence d’IA ne doit jamais empêcher la création, l’aperçu, la publication ni
  l’activation du site.

### 2. Les templates site-only sont valides

- Un template avec `supportedUsecase: ["website"]` et sans capacité `messages` est valide.
- Un tel template ne propose ni canal widget/assistant ni fonctionnalité IA.
- Ses modes d’identification déclarés (`identificationModes`) restent la référence : le
  défaut de création d’un site demeure `anonymous` (ADR-0208), et un mode non déclaré par
  le template n’est pas proposé.
- La compatibilité technique reste portée par les contrats natifs (`capabilities`, `params`,
  `dataContracts`, `identificationModes`, widget) ; `supportedUsecase` ne fait que
  proposer le template selon l’usage métier (ADR-0209).

### 3. Séquence cible de création manuelle d’un site

1. **Type d’orientation et titre du site** ;
2. **Choix du template** : seules les versions dont `supportedUsecase` contient `website`
   sont proposées (plus « Affichage par défaut »), avec leurs modes d’identification et
   capacités ;
3. **Identification et confidentialité** : `anonymous` par défaut, choix de la politique,
   `registered` uniquement sur demande explicite et si compatible avec le template ;
4. **Fonctionnalités IA optionnelles** :
   - non proposées si le template est site-only ou ne satisfait pas les conditions §1 ;
   - sinon interrupteur désactivé par défaut ; si activé, étapes de paramétrage IA ;
   - si désactivé, aucune étape IA, aucune source/configuration IA ;
5. **Paramètres d’affichage et mappings dynamiques** :
   - priorité aux `params` du template et à l’éditeur d’affichage ;
   - mappings `fiche_model`/`business_view` proposés uniquement lorsque le template déclare
     les contrats de données correspondants ;
   - un site statique sans liaison dynamique n’a ni modèle de fiches imposé ni mapping requis ;
6. **Création puis redirection directe vers les paramètres d’affichage** du projet
   (`/liens/{id}/apercu`, studio « Paramètres d’affichage »), sans imposer de revue lourde
   ni d’étape IA. Les mappings dynamiques et paramètres d’affichage restent modifiables dans
   le studio après création ; un contrat requis non résolu empêche l’activation, pas la
   conservation du brouillon/projet.

### 4. Impacts et alignement nécessaires

- **Étapes et validations manuelles** : `project-creation-flow.ts`, `ChatbotCreateForm.tsx`
  et `LinkChannelsFields.tsx` doivent rendre les étapes IA conditionnelles à
  `aiEnabled`/capacités du template, réordonner le parcours site et ne plus exiger de
  champs IA quand l’option est désactivée.
- **Création serveur** : accepter et persister un site sans assignation IA, sans
  validation de fournisseur/modèle IA, sans sources conversationnelles ni quotas IA ;
  conserver les invariants de sécurité, confidentialité et isolation.
- **Templates** : vérifier que la validation et les interfaces de création n’exigent pas
  `messages` pour un template site-only ; le widget reste soumis à `messages` lorsqu’il est
  utilisé. Les manifestes existants restent valides ; toute évolution de manifeste suit
  l’immuabilité des versions publiées.
- **Paramètres d’affichage et mappings** : réutiliser les éditeurs et compileurs natifs
  existants (params de template, data bindings, `fiche_model`, `business_view`) sans créer
  de second modèle ni de nouveau contrat ; les mappings ne sont requis que si un contrat
  déclaré les référence.
- **Aperçu et studio** : la redirection post-création cible directement les paramètres
  d’affichage ; l’activation reste bloquée tant que les contrats requis ne sont pas résolus.

## Conséquences

- Un site peut être créé et publié sans IA, avec un template site-only simple, tout en
  restant personnalisable par paramètres d’affichage et mappings dynamiques.
- La création manuelle d’un site devient plus courte et centrée sur le contenu, le template,
  l’identification/confidentialité et éventuellement l’IA choisie explicitement.
- Les templates hybrides `website` + `ai_assistant` conservent la possibilité d’activer
  l’assistant, sans l’imposer.
- La création par IA et les contrats `onir.project-bundle` v1 restent inchangés.
