---
name: onirtech-project-bundle
description: Générer un projet portable ONIR-CMS `onir.project-bundle` v1 (site dynamique, suivi métier ou assistant IA) au format JSON ou archive projet. Ne pas confondre avec un template visuel ni avec le bundle assistant historique `onir.chatbot-bundle` v1.
---
# Générer un projet portable ONIR-CMS

## Template visuel ou projet portable ?

- Un **template visuel** (`onirtech-template`) est une interface personnalisable :
  rendu, paramètres, contrats d’affichage. Il ne contient ni données, ni
  traitements métier, ni accès, ni configuration IA.
- Un **projet portable** (`onir.project-bundle` v1) assemble toute la solution :
  interfaces (références de templates visuels exacts), modèles de fiches et
  relations, statuts et retrieval, sources de données, vues métier et
  paramètres, liaisons, canaux page/widget, comptes inscrits et confidentialité,
  préférence IA, quotas, webhooks (désactivés) et slots de secrets.
  Il ne contient jamais de template visuel lui-même, seulement sa référence
  éditeur/clé/version et, optionnellement, son package dans l’archive.

## Sources contractuelles

Sur l’instance ONIR-CMS cible, charger :

- `GET /api/project-bundles/schema` (JSON Schema Draft 2020-12 `onir.project-bundle`) ;
- les exemples publics dans `/project-bundles/` :
  - `project-bundle-website-catalogue-v1.json` (site dynamique, catalogue et
    commandes, rendu natif page) ;
  - `project-bundle-assistant-v1.json` (assistant IA d’entreprise avec modèle
    de connaissances) ;
  - `project-bundle-business-monitoring-v1.json` (suivi métier avec vue DSL et
    attachement déclaré).

Le schéma est la référence. Le serveur reste l’autorité : parsing strict,
résolution des cibles locales, droits, isolation tenant, idempotence et
provisionnement déterministe. Un bundle tiers est non fiable.

## Construction

1. Décrire l’orientation (`assistant`, `website`, `business-monitoring` ou
   `null`), les canaux page/widget, l’identification (anonyme, interne,
   inscrit) et la mission (`inform`, `collect`, `hybrid`). L’activation est
   toujours différée : `activationRequested: false` ; le projet est créé inactif.
2. Déclarer chaque ressource avec une référence portable stable (`ref`) :
   modèles (`dependencies.models` + `modelVersions`), templates
   (`dependencies.templates`), confidentialités (`privacyPolicies`), vues
   (`businessViews`), attachements (`attachments`), liaisons (`bindings`).
   Aucun UUID utilisateur, organisation, conversation, provider ou clé de
   stockage. Les références `model:<key>` des vues utilisent la clé portable du
   modèle, jamais un identifiant SQL.
3. Politique de propriété (`ownershipPolicy: shared|owner|legacy_unknown`) et
   portées (`scope`, `defaultScope`) explicites. Un modèle `owner` n’exporte
   jamais ses fiches ; les fiches `shared` explicitement sélectionnées peuvent
   être livrées dans `records` avec leur `definitionSnapshot`.
4. `registered` exige `registration.kind: "explicit"`, `profileModelRef` vers un
   modèle `shared`, et les politiques d’approbation/2FA exactes. Aucun compte
   utilisateur, mot de passe, session, conversation privée ou consommation IA
   n’est transporté.
5. Sources : `project.config.informationSources.dataSources.models` (politique
   `fieldUsage` explicite par champ) et `project.legacySources` explicite
   (`flags`, `fiches`, `connaissances`, `medias`, `modelSources`). Ne jamais
   élargir une sélection vide en `all`. Les ressources de connaissance/média
   sélectionnées sont déclarées dans `dependencies.sourceResources`.
6. Vues métier : DSL déclaratif v1, `parameters` et `runtimeDefaults`,
   `visualization` déclarative, attachement `declared` avec `parameterBindings`,
   `exposedColumns`, `cacheTtlSeconds`, puis liaison `business_view`.
7. Données et fichiers : `records` et `dependencies.assets` sont optionnels et
   explicites. Ne jamais inclure de données personnelles réelles dans un
   exemple ; utiliser des données fictives. Un `$asset` ne s’utilise que dans
   un champ `image`/`file` et référence un asset `fiche_resource`.
8. Préférence IA : `ai.mode: inherit` par défaut, ou `preferred` (preset +
   modèle) si l’utilisateur le demande. Jamais de clé API, d’URL privée ni de
   credential. Quotas : valeurs projet explicites, jamais de compteurs consommés.
   Le réglage projet `aiEnabled` (ADR-0210) est explicite : `false` par défaut pour
   un site (aucun fournisseur/modèle, source conversationnelle ou quota IA requis ;
   l’IA n’est proposée que si le template hybride le permet), `true` par défaut
   pour un assistant. Le désactiver conserve les réglages IA existants sans les
   supprimer ; le bundle transporte ce booléen de manière additive.
9. Webhooks : déclarer destination/corps en slots de secrets
   (`dependencies.secrets`) ; les webhooks sont créés désactivés, aucun appel
   réseau n’est effectué.

## Archive autonome projet

Le ZIP projet contient obligatoirement :

- `project.json` : le bundle `onir.project-bundle` complet à la racine ;
- chaque asset déclaré dans `spec.dependencies.assets` à son `archivePath` :
  `assets/<fileName>` pour `fiche_resource`/`template_param`, `templates/<fileName>`
  pour `template_package`.

Aucun fichier supplémentaire, taille et SHA256 exacts, au maximum deux packages
de template. L’interface ajoute elle-même l’enveloppe binaire HTTP
(4 octets BE + métadonnées JSON + ZIP) ; livrer un ZIP nu, jamais l’enveloppe.
Un package de template correspond à une version exacte (`publisherId`, `key`,
`version`, `manifestSha256`) ; aucune installation ni téléchargement automatique
n’a lieu. Un package absent est signalé explicitement dans le plan.

## Importation

Dans le dashboard : Projets → Importer (ou Réutiliser un projet). Le parcours
accepte le contrat projet commun ainsi que l’ancien bundle assistant
`onir.chatbot-bundle` v1 pour compatibilité.

API authentifiée (session native, jamais une API publique agent) :

1. `POST /api/project-bundles/plan/final` avec `{ bundle, choices: [] }`
   (JSON) ou l’enveloppe archive (`project.json` + bytes). Réponse : brouillon,
   décisions et plan.
2. Soumettre les choix avec `{ bundle, basisHash, choices }` puis, après revue
   explicite, `confirmPlanHash` égal au `planHash` affiché. Le reçu de
   confirmation est temporaire et lié à la session, l’acteur, l’organisation,
   la route et le plan.
3. `POST /api/project-bundles/commit` avec `{ bundle, choices, basisHash,
   planHash, confirmation, idempotencyKey, secretValues }` (JSON) ou
   l’enveloppe archive équivalente sans `bundle`. Le serveur exige
   `links:import`, les droits natifs des opérations, réutilise ou crée les
   ressources sans doublon et crée un projet **inactif**.

Ne jamais automatiser la confirmation ou l’activation sans décision
utilisateur. En cas de réponse perdue, rejouer exactement la même demande avec
la même clé d’idempotence : aucun second projet n’est créé. Ne pas affaiblir
les droits, l’isolation RLS ou les validations pour faire passer un bundle.

## Sortie attendue

Produire le fichier JSON ou l’archive projet demandé, un résumé des ressources
créées ou réutilisées, des dépendances manquantes (templates/packages/assets),
des valeurs de slots à saisir (noms uniquement) et les limites connues. Ne pas
affirmer qu’un import ou un test a réussi sans résultat réel du serveur.
