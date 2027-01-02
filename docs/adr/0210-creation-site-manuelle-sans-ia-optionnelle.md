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

### 2. Contrat hôte `aiEnabled` exposé aux templates

L’activation IA est un **paramètre d’exécution du projet**, contrôlé par le backoffice
ONIR-CMS et non un paramètre visuel du template :

- le projet/lien persiste un booléen explicite `aiEnabled` ; il vaut `false` par défaut
  pour un site et `true` par défaut pour un assistant IA ;
- l’hôte injecte cette valeur en lecture seule dans le contexte du template sous
  `ctx.aiEnabled: boolean` (contrat `TemplateContext` / SDK), pour tous les rendus :
  page, widget, aperçu, aperçu studio, embarqué et harness ;
- `aiEnabled` ne doit **jamais** être déclaré dans `params` du manifeste ni déduit par
  le template de la présence d’un fournisseur, de messages ou de l’orientation : le
  backoffice est l’unique source de vérité ;
- un template qui rend des fonctionnalités IA (chat, assistant, actions IA) doit les
  afficher uniquement lorsque `ctx.aiEnabled === true` et que la capacité requise
  (notamment `messages`) est présente ; si `aiEnabled === false`, il masque ou
  désactive ces fonctionnalités et affiche son rendu de site sans IA ;
- un template hybride déclare `supportedUsecase: ["website", "ai_assistant"]` et la
  capacité `messages` ; un template site-only reste `["website"]` sans capacité
  `messages`, et n’affiche jamais d’interface IA ;
- le masquage côté template est un comportement d’interface, pas une sécurité :
  lorsque `aiEnabled === false`, l’hôte ne doit exiger ni fournisseur/modèle IA et ne
  doit déclencher aucune action ou appel IA ; les réglages IA existants sont conservés
  pour une réactivation ultérieure ;
- le SDK template expose `aiEnabled` dans les types et contextes mock/test ; le skill
  de création de template et le skill/contrat de création de projet documentent la
  valeur, ses défauts par orientation et l’exemple « masquer le chat IA quand
  `aiEnabled === false` ». Les templates existants qui ignorent ce champ restent
  compatibles.

### 3. Les templates site-only sont valides

- Un template avec `supportedUsecase: ["website"]` et sans capacité `messages` est valide.
- Un tel template ne propose ni canal widget/assistant ni fonctionnalité IA.
- Ses modes d’identification déclarés (`identificationModes`) restent la référence : le
  défaut de création d’un site demeure `anonymous` (ADR-0208), et un mode non déclaré par
  le template n’est pas proposé.
- La compatibilité technique reste portée par les contrats natifs (`capabilities`, `params`,
  `dataContracts`, `identificationModes`, widget) ; `supportedUsecase` ne fait que
  proposer le template selon l’usage métier (ADR-0209).

### 4. Séquence cible de création manuelle d’un site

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

### 5. Impacts et alignement nécessaires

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
- **SDK, skills et documentation** : ajouter `aiEnabled` à `TemplateContext`, aux
  contextes de test et au harness ; mettre à jour `skills/onirtech-template-sdk/SKILL.md`
  (règles, exemples chat masqué/affiché, tests true/false),
  `skills/onirtech-project-bundle/SKILL.md` (site sans IA avec `aiEnabled: false`,
  assistant avec `aiEnabled: true`, conservation de la configuration IA) et la
  documentation publique des templates et du SDK. Le schéma/contrat de projet doit
  porter ce booléen de manière additive et le préserver à l’import/export.

### 6. Templates pilotes : Immersive, Natural World et Nutri Editorial

Les trois templates site déjà déclarés `supportedUsecase: ["website"]` par ADR-0209 restent
les **templates de référence pour les tests de création manuelle de site** et deviennent
les premiers cobayes du contrat `ctx.aiEnabled` :

- **Immersive** (`id: immersive`), **Natural World** (`id: natural-world`) et **Nutri
  Editorial** (`id: nutri-editorial`) doivent lire `ctx.aiEnabled` et, lorsqu’il vaut
  `false`, masquer/désactiver toute l’expérience de chat IA : section conversation,
  panneau de chat, bouton flottant, entrées de menu ou boutons dont l’action ouvre le chat,
  ainsi que les actions d’identité/conversation associées ; les contenus du site, la
  navigation et les autres actions restent inchangés ;
- lorsque `ctx.aiEnabled === true`, ils conservent leur comportement conversationnel
  actuel ; les tests de template couvrent explicitement les deux valeurs ;
- leurs versions déjà publiées (`4.49.0`, `1.4.0`, `1.7.0`) ne sont pas réécrites : toute
  adaptation `ctx.aiEnabled` fait l’objet d’une nouvelle version (cibles indicatives :
  Immersive `4.50.0`, Natural World `1.5.0`, Nutri Editorial `1.8.0`), revalidée,
  réempaquetée et réimportée en préprod ;
- les versions de test site-only (`4.50.0`, `1.5.0`, `1.8.0`) restent déclarées
  `supportedUsecase: ["website"]` ; pour tester réellement la bascule `ctx.aiEnabled`
  (false → chat masqué, true → chat rendu) dans la création manuelle, les versions
  hybrides de test `4.51.0`, `1.6.0` et `1.9.0` déclarent
  `supportedUsecase: ["website", "ai_assistant"]` tout en conservant la capacité
  `messages` et le masquage du chat lorsque `ctx.aiEnabled === false`.

## Conséquences

- Un site peut être créé et publié sans IA, avec un template site-only simple, tout en
  restant personnalisable par paramètres d’affichage et mappings dynamiques.
- La création manuelle d’un site devient plus courte et centrée sur le contenu, le template,
  l’identification/confidentialité et éventuellement l’IA choisie explicitement.
- Les templates hybrides `website` + `ai_assistant` conservent la possibilité d’activer
  l’assistant, sans l’imposer.
- La création par IA et les contrats `onir.project-bundle` v1 restent inchangés, hors
  ajout additif du réglage projet `aiEnabled` et de son exposition `ctx.aiEnabled`
  aux templates.
