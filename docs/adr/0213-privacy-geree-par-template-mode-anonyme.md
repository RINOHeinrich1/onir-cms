# ADR-0213 — Consentement et documents de confidentialité gérés par le template en mode anonyme

- **Statut** : Proposé
- **Date** : 2027-01-02
- **Complète** : [ADR-0210](./0210-creation-site-manuelle-sans-ia-optionnelle.md), [ADR-0212](./0212-collecte-directe-fiches-templates-sans-ia.md)
- **Portée** : templates visuels web-component/iframe, contexte template, `AnonymousTemplatePortal`, `TemplateHost`, démarrage de conversation anonyme
- **Hors périmètre** : création IA, refonte du portail générique pour les liens legacy sans template, nouvelle politique de confidentialité ou nouveau stockage de consentement

## Contexte

En mode anonyme, `AnonymousTemplatePortal` affiche `ContactGate` (écran générique
« Avant de démarrer… » avec le texte de la politique et le lien `/confidentialite`)
dès qu’une politique de confidentialité est liée au canal, avant de monter le template.
Ce comportement est un héritage des liens de chat historiques sans template :

- `startConversation` exige explicitement `consentement === true` lorsqu’une politique
  est liée au canal (`confidentialiteId !== null`) ;
- `ContactGate` est l’écran générique qui recueille ce consentement et crée la session ;
- `AnonymousTemplatePortal` l’a réutilisé pour tous les templates, y compris ceux qui
  possèdent déjà leurs propres documents légaux (`legal_pages`) et savent afficher
  `ctx.consent` (Natural World, Nutri Editorial).

Résultat : même avec `aiEnabled = true`, un site/template doté de ses propres pages
légales est masqué par l’écran générique, et l’utilisateur ne voit pas l’affichage
personnalisé du template. Corriger uniquement le cas `aiEnabled = false` (déjà fait)
ne suffit pas pour les templates hybrides site + assistant IA.

## Décision

### 1. Capacité manifeste `privacy`

Ajouter la capacité de template `privacy` (champ `capabilities` existant) :

- un template qui déclare `privacy` s’engage à rendre lui-même ses documents de
  confidentialité et à recueillir le consentement de l’utilisateur ;
- inversement, l’hôte **ne doit pas** afficher `ContactGate` ni l’écran générique de
  confidentialité devant un template déclarant `privacy` ;
- un template sans `privacy` conserve le comportement actuel : portail générique si une
  politique est liée et qu’une session anonyme doit être créée ;
- `privacy` est une capacité déclarative de présentation/consentement ; elle ne remplace
  ni les contrats de données, ni `aiEnabled`, ni `modelForm`, ni les règles serveur.

Les templates Natural World et Nutri Editorial déclarent `privacy` et rendent leurs
propres documents (`legal_pages`, publiés) et le lien/texte de `ctx.consent`.
Immersive peut rester sans `privacy` tant qu’il n’a pas son propre rendu légal.

### 2. Consentement explicite transmis par le template

Le contexte template expose l’état et l’action standards :

- `ctx.consent` (déjà présent) : `{ texte, lien } | null` fourni par l’hôte depuis la
  politique liée au canal ;
- `ctx.state.privacyAccepted: boolean` : état initial `false` lorsque la politique est
  requise ; mis à jour par l’hôte après action du template ;
- `ctx.actions.acceptPrivacy(accepted: boolean)` : action standard appelée par le
  template après la case/le choix explicite de l’utilisateur.

L’hôte conserve l’acceptation en mémoire de session et l’utilise au démarrage de la
conversation : `POST /api/chat/session` (`ensureConversation` dans `TemplateHost`)
transmet `consentement: true` uniquement si l’utilisateur a accepté via
`acceptPrivacy(true)`. Le serveur reste l’autorité : `startConversation` continue de
refuser toute session anonyme avec politique si `consentement !== true`. Le
consentement n’est donc jamais déduit par le template ni forcé par l’hôte.

Le template doit :

- afficher sa politique personnalisée (document légal interne ou lien `ctx.consent.lien`) ;
- présenter un contrôle explicite d’acceptation (case à cocher ou équivalent accessible) ;
- appeler `ctx.actions.acceptPrivacy(true/false)` à chaque changement ;
- ne déclencher l’envoi d’un message qu’après acceptation lorsque `ctx.consent !== null` ;
- continuer à fonctionner si `ctx.consent === null` (aucune acceptation requise).

### 3. Parcours anonyme sans écran générique

- `AnonymousTemplatePortal` lit `template.capabilities` :
  - si `privacy` est déclaré : montage direct de `TemplateHost` avec `ctx.consent`,
    sans `ContactGate`, même si `aiEnabled === true` ;
  - sinon : comportement existant conservé (`aiEnabled === false` déjà bypassé, portail
    générique pour session anonyme avec politique).
- Pour les templates avec `privacy`, `TemplateHost` expose `privacyAccepted` dans
  `ctx.state`, transmet l’action `acceptPrivacy`, et n’inclut `consentement: true` dans
  `/api/chat/session` que si l’acceptation a été enregistrée.
- Si l’utilisateur tente d’envoyer un message sans avoir accepté, le serveur renvoie
  l’erreur existante (« Vous devez accepter la politique de confidentialité avant de
  discuter »), affichée par le template ; aucun message n’est perdu ni traité.
- Le portail générique et le comportement serveur restent inchangés pour les liens
  legacy et les templates sans `privacy` ; aucune régression n’est introduite.

### 4. Documents de confidentialité personnalisés

Un template peut déjà porter ses propres documents via ses paramètres (par exemple
`legal_pages` : titre, introduction, sections, publié) et les rendre dans son propre
design. `ctx.consent` fournit le texte/lien de la politique liée au canal pour le
consentement. L’hôte ne tente plus d’imposer son rendu générique lorsque `privacy` est
déclaré ; il n’injecte pas de HTML légal dans le template et ne code aucun paramètre
spécifique de template dans le cœur.

### 5. Impacts et alignement

- **Domaine/SDK** : ajouter `privacy` à `TemplateCapability` (core + SDK), typage de
  `TemplateContext.state.privacyAccepted` et `TemplateActions.acceptPrivacy`.
- **Contrat/hôte** : `AnonymousTemplatePortal`, `TemplateHost` (état, action, envoi
  `consentement`), `iframe-frame` et pont d’actions, mock SDK.
- **Skills/documentation** : `skills/onirtech-template-sdk/SKILL.md`,
  `docs/templates-visuels/norme-v1.md`, README SDK ; expliquer quand déclarer
  `privacy`, l’obligation de contrôle explicite, le rôle autoritaire du serveur.
- **Templates pilotes** : Natural World et Nutri Editorial déclarent `privacy` et
  affichent case/lien de consentement dans le chat anonyme et/ou le formulaire ;
  Immersive reste en portail générique tant qu’il n’a pas ses documents.
- **Tests** : template `privacy` sans ContactGate avec `aiEnabled=true` ; absence de
  `consentement` refusée par le serveur ; `acceptPrivacy(true)` => session avec
  `consentement:true` ; non-régression portail générique pour template sans `privacy`
  et pour liens legacy ; documentation/skill.

## Conséquences

- Un template peut afficher son propre document de confidentialité et son propre écran
  de consentement en mode anonyme, y compris avec l’IA activée, sans page générique
  imposée.
- Le consentement reste explicite et vérifié côté serveur ; l’hôte ne le fabrique pas.
- Les templates sans capacité `privacy` conservent le fallback générique sans changement.
- La personnalisation légale reste du ressort du template et de son backoffice
  (`legal_pages`), pas d’un codage en dur dans le cœur.
