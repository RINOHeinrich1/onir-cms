# create-onirtech-template

Générateur de projets de **templates visuels Onirtech**. Il crée un projet
complet et autonome, prêt à développer, tester et empaqueter.

```bash
npx @onirtech/create-onirtech-template aurora --stack react
```

Stacks disponibles : `vanilla` (défaut), `react`, `vue`.

## Ce que le générateur produit

- le **manifeste** (`onirtech.template.json` ou `src/manifest.ts`) ;
- l'**entrée** qui enregistre le Custom Element ;
- une **interface de référence** (formulaire d'identité + discussion et sources génériques) ;
- les **styles** (en chaîne pour vanilla, `?inline` pour React/Vue) ;
- les **tests** Vitest + `happy-dom` ;
- le **harness** local (hôte simulé, hors-ligne) ;
- les scripts npm `dev`, `test`, `build` (React/Vue), `validate`, `pack`.

Le nom de l'élément (`onirtech-template-<id>`) et le manifeste sont cohérents
automatiquement. En vanilla, l'intégrité SRI de l'entrée est calculée à la
génération ; en React/Vue, elle est calculée au build.

## Après génération

```bash
cd aurora
npm install
npm run dev      # harness local (http://localhost:4500)
npm test
npm run build    # React / Vue uniquement
npm run validate
npm run pack     # release/<id>-<version>.onirtech-template
```

Le projet cible `@onirtech/template-sdk` en `^0.5.0`, publié sur npm.

## Prérequis

- Node.js 22.12+ (Vite pour React/Vue).
- npm.

### `supportedUsecase` (ADR-0209)

Le champ optionnel `supportedUsecase` (camelCase) déclare les usages métier du
template : `website`, `ai_assistant`, `observability`. C'est un tableau non vide
de 1 à 3 valeurs distinctes, par exemple `"supportedUsecase": ["website"]`. S'il
est absent, la lecture et la validation considèrent `["ai_assistant"]` ; aucun
fallback vers `recommendation.orientations` n'est appliqué. Le champ est purement
descriptif : il ne donne aucune capacité, aucun droit et ne prouve pas la
compatibilité technique (`capabilities`, `params`, `dataContracts`,
`identificationModes` restent autoritaires). En création manuelle, il filtre la
proposition des templates : `website` → `website`, `assistant` → `ai_assistant`,
`business-monitoring` → `observability`. Toute modification du manifeste impose
une nouvelle version, un nouveau package et une réimportation.

## Licence

MIT.


## Vues métier (`business_view`)

Le générateur produit un projet avec `capabilities: ["data"]` possible et un
harness local (fixtures `harness-data.json`). Pour consommer une vue métier,
déclarez dans le manifeste source un contrat `data.contracts[]` avec
`provider: "business_view"`, clé, version, `inputs` et schéma compatible, puis
utilisez `ctx.data.load(key, { inputs })`. Les entrées acceptent `null`
explicite ; `system`/`actor` sont fournis par le serveur. Validez et empaquetez
avec `npm run validate` et `npm run pack`. Le SDK cible `^0.5.0`, publié sur npm.


### Profil personnel — ADR-0197 M02

Capacité additive `accountProfile`, indépendante de `account` (déconnexion).
Sur une page registered authentifiée, vérifier
`ctx.state.account?.profileAvailable === true`. Le bouton « Mon profil » peut
appeler `ctx.actions.openAccountProfile?.()` (formulaire hôte, recommandé).
Pour un rendu personnalisé, `loadAccountProfile?.()` retourne
`{status:"ok", profile}` ou `{status:"error", code, message}` ;
`updateAccountProfile?.({ revision: profile.revision, prenom: "Alice" })`
retourne le profil actualisé. Envoyer seulement les modifications souhaitées (`nom`/`prenom` au niveau du patch, champs personnalisés dans `profileData`) ; ne jamais inventer un identifiant de compte ou modifier
l'email de connexion. Sur `PROFILE_CONFLICT`, recharger avant toute nouvelle
sauvegarde. Respecter `editable`, et ne pas chercher à télécharger les
ressources privées du profil. Ne pas persister le profil dans un cache partagé.
Ces actions sont à la demande, pas des ressources eager. Sur un ancien hôte
elles peuvent être absentes ; sur un ancien template l'hôte fournit un bouton.
Harness local : `?phase=chat&registered=1` (données fictives uniquement).



### Sécurité personnelle — ADR-0197 M03

Déclarer `accountSecurity` si le template fournit le bouton « Sécurité du
compte ». Vérifier `ctx.state.account?.securityAvailable === true`, puis
appeler `ctx.actions.openAccountSecurity?.()` sans paramètre. L'hôte affiche
son propre formulaire (mot de passe actuel, nouveau, confirmation) et
déconnecte le compte après la rotation. Ne jamais collecter, relayer, mettre
en cache ni afficher le mot de passe à travers une action template.
La réussite implique une nouvelle authentification ; ne pas supposer qu'un
simple clic a changé le mot de passe. Anciennes versions : fallback hôte.
Harness `?phase=chat&registered=1` : simulation sans aucun secret.
Le réglage personnel 2FA est M04.


### ADR-0197 M04 — Double authentification email personnelle

La capacité `accountSecurity` et `actions.openAccountSecurity?.()` restent
inchangées. Le formulaire de préférence, le mot de passe courant et le code
de confirmation sont **dans l’hôte**, y compris pour un template iframe ;
aucune action de changement de sécurité SDK ne reçoit ces secrets. Le parcours historique de connexion d’un composant de confiance conserve ses signatures ; l’iframe d’organisation utilise l’authentification native du Host. Le réglage obligatoire du créateur
prime, la préférence est conservée et tout changement personnel confirmé
provoque une reconnexion. L'activation obligatoire du projet révoque les
sessions déjà ouvertes de l'application ; ne pas conserver du contenu privé
après le refus d'une session. 2FA exigée (projet OU compte) et SMTP indisponible : connexion refusée, aucune session créée, aucun contournement.

Sur le parcours d'authentification historique (`state.auth.step` =
`verify_email` ou `two_factor`), tester la présence de l'action additive
`actions.resendAuthOtp?.({challengeId})`. Utiliser le **nouveau**
`state.auth.challengeId` fourni par l'hôte ; le précédent est invalidé.
Ne pas transmettre de mot de passe ou de code à cette action de renvoi.
Les limites et l'autorité sont côté serveur ; les aperçus/harness simulent,
sans envoi SMTP. Un ancien template reste utilisable ; le bouton de sécurité
est fourni par l'hôte si nécessaire. Starter 1.14.0 ; ce contrat est inclus dans le SDK 0.5.0.


### ADR-0197 M05 — qualification transversale

- Vérifier les capacités effectives `ctx.state.account?.profileAvailable` et
  `securityAvailable`, et la présence des actions optionnelles avant usage.
  La déclaration d'une capacité ne donne aucune autorisation.
- Un template iframe d'organisation utilise la connexion/inscription native
  de confiance ; après authentification, les demandes `openAccountProfile`,
  `openAccountSecurity` et `logoutAppUser` sont prises en charge par le parent.
  Les mots de passe/codes de sécurité restent dans le document hôte. La
  déconnexion détruit le runtime iframe : ne pas attendre une résolution de
  promesse avant de nettoyer un état local, ni afficher de faux succès.
- Dans l'aperçu registered, données de compte synthétiques uniquement, pas de
  data eager réelle. Les formulaires de sécurité sont des simulations sans
  secrets. Les autres contextes d'aperçu ne changent pas.
- Harness : `?phase=chat&registered=1` donne un compte fictif et
  `?phase=auth&registered=1` une simulation de connexion. Les actions
  d'authentification sont des mocks, pas une preuve de sécurité. Le harness
  écoute uniquement sur 127.0.0.1 ; le générateur par défaut n'annonce pas de
  capacité account et n'ajoute pas automatiquement les boutons.
- Ne jamais restaurer de données privées persistées ou partagées après logout, refus ou navigation arrière ; l’hôte masque puis revalide. BFCache réel qualifié localement en standalone registered, réserve public/natif conservée. Le runtime standalone vérifie une session réelle au reload. Un export
  précédemment produit doit être reconstruit, après autorisation, pour
  intégrer ce runtime ; les releases historiques restent immuables.

Recette locale : [ADR-0197 M05](../../README-ADR0197-M05-RECETTE.md) ;
SDK 0.5.0 publié ; aucune publication de Starter sur npm.

### Contrat de développement actuel (ADR-0193/0194/0196/0197)

Le Skill `skills/onirtech-template-sdk/SKILL.md` du dépôt ou `/documentation/skill`
sur le Host cible fournit les exemples validés et les règles à jour. Les entrées
interactives déclarées sont des valeurs `runtime` ; `template` désigne le binding
publié, `assistant` la proposition IA. Seul le serveur fournit `system` et
`actor`, valide les sources puis les défauts ; `testVariables` ne sont pas des
valeurs de production. Une vue à revalider ne doit jamais être contournée.
Les fiches `owner` exigent une session registered du propriétaire ; aucun repli
partagé, aucun stockage privé persistant, aucune reconstruction de ressource
signée. Une ressource privée en iframe s’ouvre via le Host selon ses droits.
Le harness et le preview restent des simulations sans preuve d’autorisation.
La documentation du dépôt peut évoluer indépendamment de la version npm déjà
publiée ; vérifiez la version du SDK, du Skill et du Host.

## Recommandation de templates (ADR-0198)

Le bloc facultatif `recommendation` du manifeste v1 décrit des usages, pas des
capacités ni des droits. Préférer un template généraliste, personnalisable :

```json
"recommendation": {
  "scope": "generalist",
  "orientations": ["assistant", "website", "business-monitoring"],
  "useCases": ["Catalogue produits", "Espace client"]
}
```

`specialized` est possible avec au moins un usage ou secteur (`industries`).
`audiences`, `keywords`, `industries`, `useCases` et les orientations sont
facultatifs ; listes textuelles de 12 libellés distincts maximum, 120 caractères
par libellé. Ne jamais inventer une capacité à partir d'un libellé ; déclarer
les fonctionnalités effectivement implémentées dans `capabilities`,
`identificationModes`, `params` et `data.contracts`. Un ancien manifeste sans
ce bloc reste valide ; aucune installation ni compatibilité n'en est déduite.
Le nouveau helper typé existe dans la version source du SDK du dépôt ; il ne
présume pas une publication npm. Avec une version précédente, ajouter le bloc
au JSON final avant validate/pack si nécessaire. Un template connu sans
package ne peut pas être sélectionné comme template installé.
