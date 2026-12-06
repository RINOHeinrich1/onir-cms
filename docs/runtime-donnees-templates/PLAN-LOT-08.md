# Lot 08 — Plan d'action : données dynamiques des templates sans SQL libre

**Référence :** ADR 0161 (proposé) — `0161-donnees-dynamiques-templates-depuis-fiches.md`.
**Base :** archive `onir-cms-challenge-immersive-4.46-stabilization.zip`, commit indiqué `1540c07d698e2d03c8790d7ac11ff97d34962bc7`.
**Objectif de livraison :** phase 1 opérationnelle avec Immersive, puis phase 2 déclarative, puis dépréciation maîtrisée du SQL. Les lots sont séquentiels, validables et livrables en patches distincts. Pas de refonte de Puzzle, de conversation ou de tous les templates.

## 0. Préparation et règles de conduite

- Vérifier l'intégration du lot 07.A : Starter indique 1.7.0 dans l'archive et ADR 0158 absent ; Immersive est à 4.46.0. Ne pas écraser la branche qui contient Starter migré. Comparer les modifications concurrentes, les numéros d'ADR et les migrations avant chaque patch.
- Établir l'état initial de la CI avec les tests existants `load-template-data`, `link-data-bindings`, `data-contracts`, `template-query-executor`, `validate-template-data`, `validate-template-data-file`, `template-data-binding-draft`, ressources et scope des fiches. Exécuter aussi la suite Immersive (unitaires, navigateur ciblé, smoke) ; conserver les résultats de base.
- Aucun changement destructif de tables, vues ou credentials au cours de la phase 1. Aucun SQL libre dans les mappings nouveaux. Toute anomalie préexistante est distinguée d'une régression du lot 08.
- Chaque lot : `git apply --check`, tests ciblés, typecheck/lint/build appropriés, description des choix et limites ; CI complète avant intégration de la phase. Aucun test déclaré PASS s'il n'a pas été exécuté.

## 08.A — Audit opérationnel et verrouillage de la conception

**Dépendance :** accord sur ADR 0161. **Livrable :** ADR complété et inventaire de migration ; aucun comportement runtime modifié.

1. Inventorier par environnement les bindings existants, actifs/inactifs, défauts/variantes, surcharges, versions et dates de dernière utilisation. Identifier les dépendances réelles de `template_read`, compte de lecture, pool et APIs. La requête suivante est un exemple **à exécuter par un administrateur autorisé en lecture seule**, pas une requête à intégrer au template :

```sql
SELECT provider, enabled, is_default, count(*) AS bindings
FROM template_data_bindings
GROUP BY provider, enabled, is_default;

SELECT count(*) AS overrides FROM chat_link_data_bindings;

SELECT outcome, count(*) AS events, max(created_at) AS last_event
FROM template_data_audit
GROUP BY outcome;
```

Ne pas exporter les textes SQL, les valeurs de paramètres, les secrets, les URL signées ni les données métier dans un rapport partagé. Si les colonnes divergent sur un environnement, examiner la version des migrations avant d'exécuter la requête. Inventorier la compatibilité de chaque contrat, même si aucun binding actif n'existe.

2. Cartographier les gardes réelles des pages publiques, widgets, portails OTP/contact et assistants internes. Auditer notamment `/api/chat/data` et l'injection eager, ainsi que les permissions des écrans `/liens` et `/templates-visuels`. Décider quelle donnée peut être affichée avant identification et quelle donnée exige une session ; refuser les canaux non supportés au lieu d'élargir leur accès.
3. Valider la permission spécifique de publication et la portée des défauts d'organisation avec l'équipe. Définir la transaction de publication, la persistance des surcharges par surface et la gestion des brouillons/révisions. Vérifier le choix d'une nouvelle table `template_fiche_data_bindings` et les contraintes de suppression de modèles/versions.
4. Fixer le sous-ensemble de mapping v1, les limites et le comportement pour données historiques incompatibles. Vérifier les vrais modèles disponibles et les valeurs des sous-fiches. Préciser les canaux supportés pour les ressources et l'origine CMS de confiance pour les URI absolues.
5. Ajouter l'ADR au registre `docs/adr/README.md` avec statut Proposé, en conservant 0160 réservé aux autres thèmes. Confirmer 0161 libre sur la branche intégrée. Actualiser le statut après validation.

**Critère de sortie :** schéma de persistance approuvé, inventaire signé par l'exploitant, matrice des droits établie, périmètre phase 1 fermé. Les cas inconnus sont des blockers ciblés, pas des suppositions.

## 08.B — Socle fournisseur de fiches et projection

**Dépendance :** 08.A. **Livrable :** fournisseur testable sans UI, avec données réelles et contrat validé ; migration additive. Deux sous-patches recommandés B1 et B2.

### 08.B1 — Domaine, stockage et lecture bornée

| Action | Fichiers existants / extensions proposées |
|---|---|
| Introduire une union de configurations résolues SQL/fiche/désactivée | `src/domain/template-data.ts` ; nouveau module `template-fiche-data.ts` ou équivalent |
| Définir/valider arbre de mapping, cardinalité, cibles et sources | nouveau module de domaine `template-fiche-mapping.ts` ; réutiliser `src/domain/data-contracts.ts`, `src/domain/entities/chat-template.ts` |
| Ajouter repository de configuration dédié et contraintes DB | nouveau port, adaptateur PG et migration suivante libre ; conserver `0029`, `0030`, `0032` immuables |
| Résoudre précédence par version/lien/surface | nouveau résolveur de configuration effective ; réutiliser `TemplateDataBindingRepository` et `LinkDataBindingRepository` legacy |
| Lecture du modèle et des instances sans IA | `src/application/ports/fiche-collecte-repository.ts`, `src/application/ports/fiche-repository.ts`, `src/infrastructure/db/fiche-repository.ts` ; nouveau port de lecture bornée ou extension dédiée |
| Partager la portée réelle des fiches | factorisation du prédicat `listForModelRuntime`, sans modifier sa sémantique historique |

- Valider à l'enregistrement et en runtime : tenant, version, contrat, modèle par ID, surface, publication, champs source/cible, contraintes et récursion. Pas de résolution par clé approximative, de JS évalué, de copie brute de `data`.
- Limiter en SQL interne après filtrage et avant projection (`limit+1`, ordre stable). Ne pas utiliser `list()` d'administration ni `listForModelRuntime()` non bornée comme fallback. Tester les très gros champs, snapshots et tableaux d'enfants ; budget de nœuds et d'octets final.
- Implémenter projection `field/meta/constant/object/array`, contrôle des valeurs contre le schéma actuel et snapshots, omission des champs optionnels absents. Erreur pour champ obligatoire invalide ; validation finale avec `validateDataValue`.
- La forme v1 accepte un objet racine avec une collection d'objets, constantes racine et enfants embarqués ; les contrats hors sous-ensemble restent explicitement non supportés.
- Ajouter tests `template-fiche-mapping.test.ts`, `template-fiche-bindings.test.ts` (noms proposés), tests PostgreSQL de contraintes et lecture bornée.

**Gate B1 :** projection exacte de fixtures `library` et `album` réelles, variantes métier avec clés différentes, absence d'accès hors tenant/scope, aucun appel IA ou SQL configuré. Les contrats legacy restent compilables.

### 08.B2 — Intégration du cycle runtime et transport des ressources

1. Extraire l'exécution SQL actuelle derrière un fournisseur dans `load-template-data.ts` ; conserver le cycle commun : résolution → contrôle des entrées et droits → exécution → résolution des fichiers → validation → audit. Ne pas dupliquer le use case par template.
2. Modifier `template-data-runtime.ts` pour initialiser le lecteur SQL seulement après résolution d'un binding SQL. Les dépendances fiche (repositories normaux) sont disponibles même sans `TEMPLATE_DATABASE_URL` ni credentials. Tester les deux modes et l'échec typé SQL seul.
3. Dans `src/app/api/chat/data/route.ts`, valider le canal/version et propager le contexte serveur (surface, params, autorisation). Garder `templateDataLimiter`. Dans `link-template.ts`, `src/app/l/[token]/page.tsx`, `src/app/embed/[token]/page.tsx` et l'aperçu standalone, assurer la même politique lazy/eager et la disponibilité du fournisseur sans compte SQL. Confirmer les routes supplémentaires par recherche d'appels dans la branche intégrée.
4. Créer l'accès aux ressources de projection visuelle (route proposée `/api/chat/template-data-resource`, mécanisme signé distinct, sans utiliser `fieldUsage`). Réutiliser `src/domain/fiche-resource.ts`, `src/domain/source-resource-locator.ts` si approprié, `read-fiche-resource` et `src/app/api/_lib/fiche-resource-response.ts`. Ne pas assouplir le protocole conversationnel. Construire les URL absolues sur origine de confiance. Assurer que la valeur mappée et la signature correspondent aux octets originaux, revalidation du binding, de la portée, du chemin et du digest au GET/Range. Traiter les locators et cardinalités jusqu'aux bornes du contrat visuel ; un tableau de 40 pages ne doit pas être bloqué par les limites conversationnelles sans erreur explicite.
5. Protéger l'accès des canaux internes/identifiés selon 08.A ; pas d'eager avant autorisation. Les données publiées pour une page publique peuvent être lues sans engager une conversation. Ne pas mettre de secrets dans le JSON ou les paramètres du SDK. CORS/CSP du lot 04-ter conservés ; aucune ouverture des routes privées. Pas de modification de la signature conversationnelle v1/v2.
6. Fiches : aucun cache résultat dans cette phase. SQL : correction isolée de la clé `src/lib/template-data-cache.ts` et de l'ordre de résolution dans `load-template-data.ts` pour intégrer lien/surface et paramètres effectifs. Tester des liens qui partagent un binding mais pas les mêmes valeurs. Préserver TTL/révision et le format `TemplateDataResult`. Ne pas mettre en cache des données d'une session si les droits ne sont pas représentables dans la clé.
7. Ajouter fournisseur/surface à la journalisation de `template-data-audit-repository.ts` par migration additive si nécessaire. Mesurer nombre de lignes, octets du JSON final, durée et troncature ; pas de valeurs ni signature. Limiter eager, lazy et aperçu ; conserver les codes d'erreurs existants.
8. Ajouter tests de dispatch, lecture sans lecteur SQL, URL internes/externes et contrôles GET/206/416, tenant, archivage, désactivation, expiration et ressource remplacée. Tester identifications et absence de fallback quand la nouvelle source échoue.

**Gate B2 :** contrat valide chargé via HTTP en préproduction/test d'intégration sans configuration SQL, données modifiées observables au nouveau chargement, fichiers signés lus uniquement selon le mapping autorisé. CI ciblée SQL et conversation inchangée. Pas de branche métier `library` ou `album` dans le cœur.

## 08.C — Éditeur des sources depuis les paramètres d'affichage

**Dépendance :** 08.B complet. **Livrable :** configuration utilisable sans requête SQL, du choix du modèle à la publication.

### C1. API de configuration

- API administrateur pour lire les contrats, modèles/champs autorisés, configuration effective, défaut et surcharge page/widget, révision et état de publication. Valider serveur-side les droits de lecture, édition et exposition ; ne pas livrer les SQL legacy à un rôle qui n'a besoin que des paramètres visuels.
- API de sauvegarde/publication et désactivation explicite. Distinguer absence = héritage, `disabled` = refus, configuration fiche = nouveau fournisseur. Conflit de révision, transactions, version exacte, suppression et changement de template. Ne jamais accepter l'organizationId ou la version envoyés sans revalidation. Une sauvegarde de paramètres ordinaires n'efface pas un mapping.
- API d'aperçu authentifiée : même projection/validation, bornes, droits et portée réelle, pas d'audit de contenu, pas de publication ni de cache public ; les erreurs détaillées sont réservées à l'administrateur autorisé. Pas de preview anonyme de données de brouillon.
- Intégrer au cycle de création et mise à jour de lien dans `create-chat-link.ts`, `manage-chat-links.ts`, `chatbot-draft-state.ts` ou via une sauvegarde séparée explicitement transactionnelle. Conserver `link-data-bindings.ts` et les routes historiques pendant la transition. Valider le comportement si l'utilisateur change la surface ou la version avant de sauvegarder.

### C2. UX réelle

Fichiers de départ : `ChatbotCreateForm.tsx`, `ChatbotEditForm.tsx`, `LinkDataBindingsField.tsx`, `TemplateParamsFields.tsx`, `TemplatePreviewEditor.tsx`, `TemplateDataBindingsEditor.tsx`, `TemplateHost.tsx`, et les pages d'administration des templates et des liens. Localiser précisément le composant de paramètres d'affichage V2 dans la branche intégrée.

Proposer une section **Données dynamiques** proche des autres paramètres d'affichage, sans transformer les mappings serveur en valeurs publiques de `ctx.params`.

| Étape UX | Contrôle attendu |
|---|---|
| 1. Contrat | Libellé et forme attendue ; badge requis/facultatif par champ |
| 2. Source effective | Héritage, modèle, ancienne source SQL ou désactivation ; indication de la surface/version |
| 3. Modèle | Liste des modèles accessibles, choix explicite, explication de la portée |
| 4. Correspondance | Cibles dérivées du contrat, champs compatibles, enfants via arbre ; auto-suggestions non validées |
| 5. Limite | Nombre max de fiches et limites du contrat, ordre stable expliqué |
| 6. Aperçu | Nombre de fiches, JSON final, erreurs par chemin, échantillon borné ; aucune valeur cachée exposée |
| 7. Publication | Confirmation de l'exposition publique et enregistrement explicite ; révision / source effective affichées |

Les constantes doivent être identifiables (ex. titre racine de l'album) ; aucun champ automatiquement sélectionné pour être publié. Afficher les mappings invalides suite aux évolutions de modèles. Pour les templates avec deux canaux, modifier le canal concerné sans écraser l'autre. L'éditeur de défaut version/organisation utilise la même UX. L'ancien écran SQL est marqué déprécié, reste disponible pour maintenance/migration des sources existantes ; aucun nouveau SQL proposé dans le parcours standard.

Adapter le preview lazy du Host : les résultats autorisés de l'aperçu doivent être fournis au template sans utiliser une configuration publique incorrecte, ni transmettre le mapping interne. À la création, si le lien n'existe pas encore, afficher un aperçu de structure ou des fixtures ; ne pas contourner le scope.

**Gate C :** en préproduction/test UI, créer un lien, choisir un modèle, mapper une sous-collection, prévisualiser, sauvegarder, recharger, modifier/désactiver/faire hériter et changer de version. Tests de permissions négatives, conflits de révision, draft, sauvegarde page/widget et défaut hérité. Le JSON public ne contient pas le mapping. Template sans contrats : UI inchangée.

## 08.D — Validation fonctionnelle Immersive (fin phase 1)

**Dépendance :** 08.C. **Livrable :** cas de référence sans SQL ; version de template seulement si une adaptation est nécessaire.

Créer dans une organisation de test, via les parcours normaux `/donnees` :

| Modèle | Champs minimum |
|---|---|
| Page de livre | `numero` (number entier), `texte` (textarea), `illustration` (image) |
| Livre | `titre` (text), `pages` (tableau_de_fiches -> Page de livre) |
| Page d'album | `titre`, `legende`, `texte`, `illustration` |

Créer 2 livres avec plusieurs pages, et 3 pages d'album (dont une image interne et une externe), plusieurs fiches hors scope/archivées et un autre tenant. Utiliser des textes de test et images autorisées. Mapper exactement `library` et `album` comme dans ADR 0161 ; utiliser l'ID de fiche pour les champs `id` racine, ne pas confondre `media_id`. Vérifier aussi limites 50 livres/40 pages/100 pages et maxLength des textes. Cas 0 livre / 0 page, valeur obligatoire absente et erreur explicite.

Vérifier l'absence de compte SQL : test d'environnement sans `TEMPLATE_DATABASE_URL` et sans lecteur provisionné, et aucun appel au port `TemplateQueryExecutor` avec les deux bindings fiches. Ne jamais retirer des credentials réels en production pour ce test. Vérifier que le fournisseur legacy continue à fonctionner dans l'environnement qui en possède un.

Exécuter les parcours Immersive dans un vrai navigateur : ouverture bibliothèque et pupitre, navigation des pages, affichage image/texte, édition de contenu puis nouveau montage, expiration/renouvellement de ressource, écran mobile, conversation et enrichissement différé, démontage/remontage. Observer les états `books=[]`, `pages=[]`, chargement, non-configuré, disabled, erreur et refus. Ne pas déclencher le repli galerie après refus ; conserver les anciens replis prévus pour un template non configuré avec médias indépendamment autorisés. Tester que le chargement de données n'est pas rejoué sur chaque rendu et que les résultats tardifs d'une ancienne session sont ignorés.

Fichiers de template à examiner si correction nécessaire : `template-kit/template-immersive/src/index.js` (`#maybeLoadLibrary`, `#maybeLoadAlbum`, `#entries`), `src/ui/library.js` et tests correspondants. Ne pas changer les contrats JSON v1 s'ils sont suffisants. Ne pas toucher à la scène 3D ou au composer pour des raisons étrangères au lot. Si changement de code, augmenter version après vérification des versions publiées, recalculer SRI et packager avec CLI officiel. Pas de changement de Starter, Natural World, Nutriva ou Puzzle.

**Commandes repères (confirmer les scripts de la branche) :**

```bash
npm test -- tests/load-template-data.test.ts tests/link-data-bindings.test.ts tests/data-contracts.test.ts
npm test -- tests/template-query-executor.test.ts tests/validate-template-data.test.ts tests/validate-template-data-file.test.ts
npm run test:immersive --prefix template-kit
node template-kit/bin/test-immersive-sources.mjs
npm run smoke:immersive --prefix template-kit
npm run check:full
```

Ajouter les tests B/C à ces commandes et exécuter les suites HTTP/PostgreSQL selon la configuration officielle du dépôt. Comparer le smoke à la baseline actuelle de la branche stabilisée, sans modifier les budgets pour masquer un échec.

**Gate D / GO phase 1 :** les deux contrats chargés avec des fiches autorisées, aucune configuration SQL nécessaire, UX d'administration complète et matrice de sécurité passée. Intégration/déploiement de phase 1 seulement après validation de l'agent et tests réels. Si le besoin de lancement exige de limiter le risque, ne commencer la phase 2 qu'après ce GO.

## 08.E — Conditions déclaratives (phase 2)

**Dépendance :** phase 1 validée et déployable. **Livrable :** filtre métier déclaré, sans SQL libre.

1. Ajouter le schéma de conditions `field/operator/value`, opérateurs fermés et typage par champ. Valider les valeurs fixes et références à des paramètres scalaires déclarés de la surface. Un champ supprimé, type changé ou paramètre absent rend le binding invalide. Pas de filtre facultatif silencieusement ignoré.
2. Compiler des prédicats internes paramétrés ; filtrage scope AND conditions avant limite et ordre. Ne pas construire des clés SQL depuis des chaînes non validées. Définir précisément les cas valeur absente/vide, nombres et dates. Les `inputs` SDK ne deviennent pas des conditions arbitraires. Pas de jointure ni recherche sémantique.
3. Ajouter le constructeur de conditions UI : champ, opérateur, valeur fixe ou paramètre. Prévisualiser le périmètre filtré et les valeurs effectives au bon canal. L'édition du paramètre d'affichage peut changer le résultat au prochain chargement ; tester la séparation page/widget.
4. Vérifier les conditions à l'accès aux ressources signées, ainsi que les droits, le binding et les références actuels. Cache fiche toujours désactivé ; ne proposer un cache qu'après étude distincte des révisions, invalidations et autorisations multi-instance.
5. Ajouter des tests `statut=publie`, `langue=param langue`, `categorie=param categorie`, IN borné, dates/nombres, injection, paramètre absent, filtres avant limite, changement de paramètre et fichier devenu hors filtre. Tester l'équivalence avec les requêtes SQL legacy simples dans l'inventaire.

**Gate E :** résultats déterministes, aucun élargissement par valeurs manquantes ou injection, dynamique conservée, CI complète. Les mappings sans conditions de phase 1 conservent leur comportement.

## 08.F — Migration, dépréciation et retrait du fournisseur SQL

**Dépendance :** phases 1/2 validées et besoins des bindings existants couverts. **Livrable :** migration opérationnelle et rapport de compatibilité. Le retrait physique est un projet ultérieur soumis à décision.

- Pour chaque binding existant : version/contrat, variante/lien/surface, état, portée, fonction de requête (jointures, filtres, ordre, enfants, agrégats), possibilité de migration. Classer : simple, phase 2, non représentable, obsolète. Rien à convertir automatiquement si aucun binding actif, mais conserver le chemin de compatibilité jusqu'à inventaire complet.
- Configurer la source fiche en parallèle, comparer la forme, les valeurs normalisées, l'ordre, les droits et la lisibilité des ressources sous les mêmes contextes ; ne pas comparer littéralement deux signatures d'URL variables. Obtenir validation métier pour chaque différence intentionnelle. Basculer explicitement sans écraser les surcharges, prévoir rollback de sélection.
- Si le mapping n'est pas équivalent (agrégats, jointures, conditions complexes), conserver SQL pour ce cas ou définir un futur ADR ; ne pas fabriquer une conversion partielle. Refuser la création de nouveaux bindings SQL par défaut via règle serveur explicite de dépréciation ; conserver maintenance autorisée pendant la transition.
- Observer les audits par fournisseur et les bindings/références dans chaque environnement pendant une fenêtre d'observation convenue avec l'exploitant (durée à fixer au GO, pas de suppression planifiée sur un simple zéro instantané). Conserver les logs sans contenu métier.
- Préparer une décision séparée de retrait : inventaire complet des consommateurs, sauvegarde et restauration testées, zéro usage nécessaire, migration de toutes les sources utilisées, validation des rôles et de la rétention d'audit. Alors seulement supprimer routes legacy, exécuteur, pool, credentials et tables/vues sans dépendance. Documenter le rollback possible. Aucune commande `DROP` dans ce plan initial.

**Gate F :** l'exploitant sait quelles sources ont basculé, lesquelles restent SQL, comment restaurer une configuration, et peut désactiver progressivement les anciennes possibilités. Retrait physique hors de la phase 1 et conditionné par un ADR dédié.

## 9. Matrice minimale de tests d'acceptation

| ID | Niveau | Scénario | Résultat attendu | Lot |
|---|---|---|---|---|
| M01 | Unitaire | Champ source de nom différent de la cible | Projection correcte | B1 |
| M02 | Unitaire | ID stable + constantes racine | Types/valeurs conformes | B1 |
| M03 | Unitaire | Sous-fiche + tableau imbriqué, modèle enfant différent | Projection explicite, ordre stable | B1 |
| M04 | Unitaire | Champ obligatoire absent, type incompatible, schéma ancien | Erreur typée, pas de fabrication | B1 |
| M05 | Unitaire | Facultatif absent | Propriété omise | B1 |
| M06 | Unitaire | Clé dangereuse, mapping vers cible inconnue, cycle | Rejet | B1 |
| M07 | Intégration DB | Même contrat/clé de modèle dans deux organisations | Aucune fuite | B1 |
| M08 | Intégration DB | Portées global/inherit/restricted/none + archivée | Prédicat identique aux règles actuelles | B1 |
| M09 | Intégration DB | Plus de fiches que limite | Limite en base, tri stable, meta.truncated | B1 |
| M10 | Unitaire/DB | Version/surface incompatibles, modèle supprimé | Refus, pas de substitution | B1 |
| R01 | Intégration HTTP | Aucun compte SQL provisionné, binding fiche | Succès | B2 |
| R02 | Intégration HTTP | Binding SQL encore configuré | Résultat legacy conforme | B2 |
| R03 | Intégration HTTP | Binding fiche invalide avec SQL présent | Pas de fallback SQL | B2 |
| R04 | Intégration HTTP | Surcharge legacy et nouveau défaut | Précédence documentée, changement explicite | B2 |
| R05 | HTTP | Lien inactif, expiré, org suspendue, canal désactivé | Refus | B2 |
| R06 | HTTP | Canal interne sans session/identification requise | Refus lazy/eager/ressource | B2 |
| R07 | HTTP | Eager avant autorisation, lazy après | Aucune exposition prématurée | B2 |
| R08 | HTTP | Champ non mappé, données sensibles dans une fiche | Absent du JSON et pas de capability | B2 |
| R09 | HTTP | Image interne, URL absolue, externe HTTP(S) | Contrat valide, pas de clé privée | B2 |
| R10 | HTTP | Fichier signé, Range 206 et 416 | Transport conforme au lot 04-ter | B2 |
| R11 | HTTP | Modification signature/tenant/contrat/chemin/surface | Refus | B2 |
| R12 | HTTP | Révocation, archivage, référence remplacée, expiration | Accès futur refusé | B2 |
| R13 | HTTP | Fichier opaque et CORS iframe autorisée | Octets corrects, aucun script exécuté | B2 |
| R14 | HTTP | JSON > plafond / eager > 64 Kio / timeout | DATA_LIMIT ou DATA_TIMEOUT | B2 |
| R15 | HTTP | Deux liens mêmes binding SQL et inputs, paramètres distincts | Pas de mélange de cache | B2 |
| R16 | HTTP | Modification fiche entre deux chargements | Résultat actualisé, cached=false | B2 |
| R17 | HTTP | Audit nouveau fournisseur | Métadonnées seulement | B2 |
| U01 | UI + HTTP | Utilisateur lecture sans droit publication | Publication refusée côté serveur | C |
| U02 | UI | Défaut version, surcharge page/widget, désactivation | Source effective visible et exacte | C |
| U03 | UI | Brouillon, preview lazy, sauvegarde/rechargement | Brouillon jamais publié implicitement | C |
| U04 | UI + HTTP | Conflit de révision et changement de version | Refus ou migration explicitement validée | C |
| U05 | UI | Contrat sans mapping et template sans data | États corrects, aucun nouveau contrôle inutile | C |
| I01 | Navigateur | Bibliothèque et album avec images depuis fiches | Lecture 3D complète, sans SQL | D |
| I02 | Navigateur | Collection vide vs erreur vs désactivée | Aucun repli trompeur | D |
| I03 | Navigateur | Nouveau montage, édition de contenu, réponse tardive | Données actuelles, session correcte | D |
| I04 | Navigateur | Conversation + enrichissement pendant consultation | Aucun rejeu du dialogue/scène | D |
| I05 | Navigateur | Mobile, démontage/remontage, smoke, package | Pas de régression Immersive | D |
| F01 | DB | Conditions AND avec paramètres du canal | Filtre avant limite, ordre stable | E |
| F02 | DB/HTTP | Paramètre manquant, type changé, injection | Échec fermé | E |
| F03 | HTTP | Ressource dont la fiche ne satisfait plus le filtre | Refus | E |
| L01 | Opérationnel | SQL non représentable | Pas de migration automatique | F |
| L02 | Opérationnel | Bascule/rollback explicite d'une variante | Pas de perte de configuration ou d'élargissement | F |

## 10. Découpage de livraison recommandé

| Livrable | Contenu | Validation préalable |
|---|---|---|
| 08.A | ADR final + inventaire | Accord équipe |
| 08.B1 | Domaine, migration additive, projection, port borné | Tests unitaires/DB |
| 08.B2 | Cycle provider, lazy/eager, ressources, audit, cache legacy | Tests HTTP/DB/sécurité |
| 08.C | Administration et aperçu | Tests réels de l'éditeur et permissions |
| 08.D | Validation Immersive + éventuel correctif template | Smoke et préproduction |
| 08.E | Conditions déclaratives | Phase 1 validée |
| 08.F | Migration et dépréciation | Inventaire et observation |

L'agent remet pour chaque patch : base réelle, fichiers impactés, ADR et choix, commandes exécutées et résultat, limites non testées, procédure de rollback. L'intégration est séquentielle : ne pas lancer en parallèle des modifications incompatibles du domaine ou de la même migration.

**Hors périmètre :** orchestration IA, sélection conversationnelle, `fieldUsage`, collecte, génération de fiches, refonte SDK, composition Puzzle, jointures arbitraires, agrégations configurables, pagination SDK, nouvelles stratégies de cache et retrait destructif immédiat.

## 11. Message de lancement du chantier (à transmettre après validation)

Étudier l'ADR 0161 et ce plan sur la branche réellement intégrée. Commencer par 08.A, produire l'inventaire et confirmer les permissions/portées, la migration additive et la précédence de résolution. Conserver les contrats ADR 0026, les appels `ctx.data.load`, le runtime conversationnel et les fonctionnalités d'Immersive. Proposer ensuite 08.B1 seul, avec tests du mapping générique, lecture bornée et isolation. Ne pas implémenter les conditions ou supprimer SQL avant validation de la phase 1. Ne pas modifier de template ou de contrat pour contourner une incapacité du fournisseur ; documenter la limitation si elle est réelle. Les noms de modules/tables nouveaux et les bornes proposées peuvent être affinés dans 08.A, mais les invariants de sécurité et d'indépendance sont obligatoires.

**État présent :** audit statique du ZIP et conception uniquement ; aucun code applicatif, migration SQL ou test d'implémentation n'a été exécuté. Les commandes d'inventaire sont des propositions à exécuter dans les environnements autorisés, et non des résultats observés en base.


## État de livraison 08.B1

Socle préparé sur le commit `1540c07d698e2d03c8790d7ac11ff97d34962bc7`. Le lot 08.A reste partiellement ouvert (inventaire réel, permission de publication, garde interne). Aucun changement visible du Host tant que ces points ne sont pas validés. Le repository de publication et l'API de configuration seront réalisés dans 08.C, après définition des droits. Voir le complément de l'ADR 0161 pour les limites et le choix de révisions de schéma. Le prochain lot est 08.B2 après revue et CI B1.
