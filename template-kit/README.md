# Starter-kit — Templates visuels Onirtech

Développez, testez et empaquetez un **template visuel** (interface publique du chat
et du formulaire de prospection) conforme à la norme **`onirtech.template-host.v1`**.

> Norme de référence : [`../docs/templates-visuels/norme-v1.md`](../docs/templates-visuels/norme-v1.md)
> Décision d'architecture : [ADR-0019](../docs/adr/0019-templates-visuels-package-ui.md)

## Garantie : aucune connexion à la prod

Le kit fournit un **hôte simulé** (harness) qui implémente le **côté hôte** du contrat
avec des **données MOCK**. Le développement est **100 % hors-ligne** : aucune base,
aucune API, aucun secret, aucun lien. **Ne pointez jamais** un environnement de dev
vers la prod ; l'intégration réelle passe par l'**admin** (panneau « Templates visuels »).

## Prérequis

- Node.js 22.12+ (cible officielle des scaffolds et de Vitest 5 ; SDK 0.5.0 publié sur npm).

## Cycle de développement

```bash
# 0. dépendances du kit (fflate) — une fois
npm install

# 1. créer un template à partir de la référence (--stack vanilla|react|vue)
node bin/create-onirtech-template.mjs mon-template --stack vanilla
cd mon-template

# 2. développer en local (harness MOCK + live-reload)
node ../harness/host.mjs --dir .          # → http://localhost:4500

# 3. valider (manifeste + Custom Element + intégrité SRI)
node ../bin/onirtech-template.mjs validate .

# 4. empaqueter → release/<id>-<version>.onirtech-template (+ release.json)
node ../bin/onirtech-template.mjs pack .
```

Puis **importez** l'archive dans le panneau (onglet **Templates visuels**) et
**rattachez-la** à un lien de chat.

## SDK des templates (`@onirtech/template-sdk`)

Le kit embarque le générateur **multi-stack** `create-onirtech-template` : il produit
un projet complet et auto-suffisant, avec le nom d'élément cohérent entre le
manifeste, l'entrée et les tests.

```bash
# depuis le dépôt (version actualisée du générateur)
node bin/create-onirtech-template.mjs aurora --stack react    # ou vue | vanilla

cd aurora
npm install
npm run dev        # harness MOCK + build watch (React/Vue/TS)
npm test           # tests unitaires (createMockContext, mountTemplate)
npm run build      # React / Vue / TypeScript uniquement
npm run validate   # manifeste + entrée + intégrité (SRI)
npm run pack       # release/<id>-<version>.onirtech-template
```

| Stack | Build | Entrée du manifeste | Styles |
| --- | --- | --- | --- |
| `vanilla` | aucun | `src/index.js` | `src/styles.js` (constante `CSS`) |
| `react` | Vite | `dist/index.js` | `styles.css?inline` |
| `vue` | Vite | `dist/index.js` | `styles.css?inline` |

Les projets générés ciblent le SDK `^0.5.0` publié sur npm et rendent les champs
`message.sources` par type (`src/sources.js`, testé par `tests/sources.test.js`).
Le SDK 0.5.0 et le générateur 0.2.0 sont publiés sur npm.

- API et quick starts : [`../packages/template-sdk/README.md`](../packages/template-sdk/README.md)
- Décision : [ADR-0024](../docs/adr/0024-sdk-javascript-templates.md)
- Workflow public : `/documentation/sdk`

## Structure d'un template

```text
mon-template/
├── onirtech.template.json   # manifeste (norme v1)
├── src/index.js             # Web Component enregistrant l'élément déclaré
└── release/                 # produit par `pack` (archive + release.json)
```

## Contrat (résumé)

Le template reçoit un **contexte gelé** `OnirtechTemplateContext` (via
`element.onirtechContext`) et **appelle des actions** :

- **lit** : `link`, `brand`, `theme`, `state` (phase `identity`/`chat`, messages,
  statut, `fallback`, sources conversationnelles), `resources` (`data`, `modelForm`) — filtrés par
  `capabilities`.
- **actions** : `submitIdentity`, `sendMessage`, `finish`, `selectFallback(id)`,
  `openCollectionForm`, `request(capability)`, `openMedia`, `resize`.
  Pour les contrats de données déclarés : `ctx.data.load(key)`.

Le template **n'accède jamais** à la base ni aux API métier : c'est l'hôte qui exécute. Il charge les ressources signées fournies par l’hôte.
Le transport change (Web Component pour `official`/`verified`, iframe sandboxée
pour `community`) mais **le contrat logique est identique**.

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

## Template de référence

`template/` est un template **complet et fonctionnel** (formulaire d'identification,
chat, affichage des sources génériques) : servez-vous en comme point de départ.


## Vues métier (`business_view`)

Deux exemples A/B de consommation directe d’une même vue métier sont fournis
dans `template-kit/examples/business-view/` (rendu tableau et graphique), avec
leur manifeste `provider: "business_view"` et leur fixture `harness-data.json`.
Le harness local charge les fixtures via `ctx.data.load` en acceptant `null`
 explicite dans `inputs`. Ces exemples illustrent le contrat
`TemplateBusinessViewData` ; les résultats conversationnels `business_view`
restent rendus via `message.sources` par les templates Starter et Immersive.


### Profil personnel — ADR-0197 M02

Capacité additive `accountProfile`, indépendante de `account` (déconnexion).
Sur une page registered authentifiée, vérifier
`ctx.state.account?.profileAvailable === true`. Le bouton « Mon profil » peut
appeler `ctx.actions.openAccountProfile?.()` (formulaire hôte, recommandé).
Pour un rendu personnalisé, `loadAccountProfile?.()` retourne
`{status:"ok", profile}` ou `{status:"error", code, message}` ;
`updateAccountProfile?.({ revision: profile.revision, prenom: "Alice" })`
retourne le profil actualisé. Envoyer seulement les modifications souhaitées
dans `profileData` ; ne jamais inventer un identifiant de compte ou modifier
l'email de connexion. Sur `PROFILE_CONFLICT`, recharger avant toute nouvelle
sauvegarde. Respecter `editable`, et ne pas chercher à télécharger les
ressources privées du profil. Ne pas persister le profil dans un cache partagé.
Ces actions sont à la demande, pas des ressources eager. Sur un ancien hôte
elles peuvent être absentes ; sur un ancien template l'hôte fournit un bouton.
Harness local : `?phase=chat&registered=1` (données fictives uniquement).
Aucune publication npm incluse dans M02.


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
Le réglage personnel 2FA est M04. Aucune publication npm incluse en M03.


### ADR-0197 M04 — Double authentification email personnelle

La capacité `accountSecurity` et `actions.openAccountSecurity?.()` restent
inchangées. Le formulaire de préférence, le mot de passe courant et le code
de confirmation sont **dans l’hôte**, y compris pour un template iframe ;
aucune action SDK ne reçoit ces secrets. Le réglage obligatoire du créateur
prime, la préférence est conservée et tout changement personnel confirmé
provoque une reconnexion. L'activation obligatoire du projet révoque les
sessions déjà ouvertes de l'application ; ne pas conserver du contenu privé
après le refus d'une session.

Sur le parcours d'authentification historique (`state.auth.step` =
`verify_email` ou `two_factor`), tester la présence de l'action additive
`actions.resendAuthOtp?.({challengeId})`. Utiliser le **nouveau**
`state.auth.challengeId` fourni par l'hôte ; le précédent est invalidé.
Ne pas transmettre de mot de passe ou de code à cette action de renvoi.
Les limites et l'autorité sont côté serveur ; les aperçus/harness simulent,
sans envoi SMTP. Un ancien template reste utilisable ; le bouton de sécurité
est fourni par l'hôte si nécessaire. Starter candidat 1.14.0 ; aucun npm publish.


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
- Le runtime standalone vérifie une session réelle au reload. Un export
  précédemment produit doit être reconstruit, après autorisation, pour
  intégrer ce runtime ; les releases historiques restent immuables.

Recette locale : [ADR-0197 M05](../README-ADR0197-M05-RECETTE.md) ;
aucune publication ni montée de version npm/Starter dans ce lot.
