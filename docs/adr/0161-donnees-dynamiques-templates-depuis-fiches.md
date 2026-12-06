# ADR 0161 — Données dynamiques des templates depuis les modèles de fiches

- **Statut :** Proposé — socle 08.B1 implémenté ; validation opérationnelle et CI restantes
- **Date :** 2026-12-05
- **Base auditée :** `onir-cms-challenge-immersive-4.46-stabilization.zip`, commit indiqué dans le commentaire ZIP `1540c07d698e2d03c8790d7ac11ff97d34962bc7`.
- **Décideurs :** équipe ONIR-CMS
- **Relations :** fait évoluer l'ADR 0026 (fournisseur SQL), complète les ADR 0140, 0142 et 0152. Préserve les ADR 0146, 0148 à 0154 et 0159 ; ne modifie pas leurs contrats conversationnels.
- **Numérotation :** 0161 proposé pour conserver la réservation précédente de 0160 aux autres thèmes. Vérifier l'absence de collision avant intégration.
- **Plan associé :** `docs/runtime-donnees-templates/PLAN-LOT-08.md`.

## 1. Contexte et problème

Le système ADR 0026 permet à un template de déclarer `data.contracts` et de demander une ressource dynamique avec `ctx.data.load(key, options?)`. L'organisation configure un fournisseur SQL, une racine, des enfants, des paramètres et des limites. Le runtime résout le binding, lit les vues `template_read`, assemble et valide le document. L'objectif est de garder cette abstraction utile, tout en remplaçant progressivement la configuration SQL par le domaine unifié des fiches.

Les modèles et instances de fiches doivent être la source de vérité métier. Le template définit **la forme de sortie**, l'exploitant définit **la correspondance et l'autorisation d'exposition**, le backend définit **la sécurité et la politique d'exécution**. Le template n'a pas à connaître les noms des champs de stockage, la base de données, ni la source physique.

Le besoin n'est ni une recherche IA, ni une collecte, ni la restitution de `message.sources`. Il s'agit d'une projection déterministe, en lecture seule, de données structurées vers un contrat de présentation. Une modification de contenu dans `/donnees` doit être observable au prochain chargement, sans reconstruction ni republication du template.

## 2. État réel du code audité

| Composant existant | Constat dans l'archive | Conséquence |
|---|---|---|
| `src/domain/template-data.ts` | `TemplateDataBinding.provider` est limité à `"sql"`. | Introduire un fournisseur de fiches sans dupliquer les contrats et résultats publics. |
| `src/domain/data-contracts.ts` | Schémas fermés et bornés ; `format: uri` accepte des URL absolues HTTP(S). | Conserver la validation ; générer des URL compatibles, non des clés de stockage. |
| `src/application/use-cases/visual-templates/load-template-data.ts` | Résolution, entrées, cache, SQL, assemblage, validation, audit dans un même use case. | Séparer exécution du fournisseur et cycle commun ; aucune spécialisation `library`/`album` dans le cœur. |
| `src/infrastructure/db/template-data-runtime.ts` | `templateDataDependencies()` appelle immédiatement `getTemplateDataExecutor()`. Le compte lecteur est requis même avant de choisir le binding. | Initialiser SQL uniquement si le fournisseur effectif est SQL. Fonctionner sans `TEMPLATE_DATABASE_URL` et sans compte lecteur pour les fiches. |
| `src/lib/template-data-cache.ts` | Clé = organisation, binding, révision, contrat, entrées ; pas de lien, surface ni valeurs résolues de `link:<param>`. | Risque de résultats incorrectement partagés si deux liens utilisent le même binding avec paramètres/portées différents. Aucun nouveau cache partagé par binding seul. |
| `src/app/api/chat/data/route.ts` | Vérifie token, activation, organisation, expiration, canal, spec ; prend `channel.visualTemplateParams`. Pas de vérification spécifique de l'identité `internal` dans cette route. | Réutiliser les gardes ; traiter explicitement l'autorisation de l'assistant interne et les éventuels contrôles de phase avant de publier des données. |
| `src/application/use-cases/visual-templates/link-template.ts` | Charge les contrats `eager` dans `context.resources.data` ; appelle le loader avec les paramètres du canal. | Appliquer les mêmes règles d'autorisation/projection que pour `lazy` ; corriger la cohérence des paramètres d'aperçu. |
| `src/components/templates/TemplateHost.tsx` | `loadData` appelle `/api/chat/data` ; en aperçu, ne lit que les instantanés déjà injectés. | Fournir un vrai aperçu contrôlé pour les contrats lazy, sans appel public avec une configuration brouillon. |
| `src/components/links/LinkDataBindingsField.tsx` | Sélection d'ID de binding existant par contrat ; utilisée dans les formulaires de création/modification. | Remplacer cette UX par une configuration déclarative proche des paramètres d'affichage ; garder un accès legacy transitoire. |
| `src/application/use-cases/links/link-data-bindings.ts` | Surcharges `contractKey -> bindingId` validées par organisation/version/contrat. | Ne pas réutiliser aveuglément ce stockage non différencié par surface pour les nouveaux mappings. |
| `src/infrastructure/db/migrations/0029_template_data_bindings.sql` et 0030/0032 | Tables historiques, contrainte `provider='sql'`, colonnes SQL obligatoires, variantes et défauts. Audit séparé, `binding_id` sans FK vers le binding. | Migration additive ; ne pas modifier les migrations historiques ; préserver les données et journaux. |
| `src/infrastructure/db/fiche-repository.ts` | `listForModelRuntime` filtre organisation, modèle, archivage, portée globale/héritée/restreinte ; tri `created_at,id`, mais retourne toutes les lignes éligibles. | Partager le prédicat de portée ; ajouter un port de lecture bornée avec limite en base, sans passer par la recherche IA. |
| `src/app/api/chat/source-resource/route.ts` | Vérifie la sélection conversationnelle et `context_and_source`, le chemin et le digest signés. | Ne pas détourner cette route ni activer une source conversationnelle pour faire fonctionner un catalogue visuel. |

Le code source ne permet pas de confirmer l'état réel de `template_data_bindings` et `template_data_audit` en préproduction. L'absence de lignes indiquée par l'exploitant est une information opérationnelle à vérifier sur chaque environnement ; elle ne justifie pas une suppression immédiate.

**Point de vigilance de branche :** le manifeste Starter embarqué dans cette archive indique encore 1.7.0 et aucun fichier ADR 0158 n'est présent, tandis qu'Immersive est bien en 4.46.0 et l'ADR 0159 existe. Ne pas réintroduire une ancienne version de Starter lors de l'intégration du lot 08. Vérifier la branche de référence et la fusion du lot 07.A avant application de futurs patches. Cela ne bloque pas l'ADR.

## 3. Décision : fournisseur générique, contrat inchangé

Conserver la capacité `data`, le manifeste `data.contracts`, ses versions et ses schémas, `ctx.data.load`, `TemplateDataResult`, les codes d'erreur et les modes lazy/eager. Aucun nouveau contrat SDK requis en phase 1. Les templates historiques doivent pouvoir utiliser le nouveau fournisseur sans changer le manifeste lorsque leur forme de sortie reste identique.

Introduire un fournisseur `fiche_model` distinct du fournisseur `sql` ; le cycle commun résout une configuration effective, autorise, exécute le fournisseur approprié, valide le document, applique les limites et journalise. L'exécution SQL reste derrière son port actuel ; l'exécution fiche ne dépend ni du SQL configuré par l'exploitant, ni du compte lecteur, ni du moteur IA. Les requêtes paramétrées internes des repositories PostgreSQL restent normales : « sans SQL » signifie sans SQL libre dans la configuration, pas sans base relationnelle.

```
Contrat du template (schema)
  -> paramétrage d'affichage / configuration de source serveur
  -> résolution de la configuration effective et des droits
  -> fournisseur fiche_model : lecture des fiches autorisées
  -> projection explicite et récursive + résolution des ressources
  -> validation du document complet + limites + audit
  -> Host / ctx.data.load / eager snapshot
  -> rendu par le template
```

Les modules techniques ne connaissent aucun nom métier. Les exemples `books`, `pages`, `library` et `album` ci-dessous sont des données de configuration et des tests, pas des branches conditionnelles du cœur.

## 4. Modèle de configuration et persistance

### 4.1. Séparer l'UX de la nature du paramètre

Le terme « paramètre d'affichage dynamique » désigne une section de configuration dérivée des contrats de données du template. **Ne pas ajouter un pseudo-type `fiche_model` à `TemplateParamValue` en phase 1.** Les types existants dans `template-params.ts` décrivent des valeurs consommables par le template. Un mapping contient des décisions d'autorisation, des identifiants de modèles et des chemins de projection : il appartient au serveur. Il ne doit pas être inclus dans `ctx.params`, le manifeste public, un export de paramètres visuels ou un message iframe.

L'éditeur de paramètres d'affichage affiche une carte par contrat déclaré. L'administrateur choisit une source, effectue le mapping, teste un aperçu, puis enregistre/publie explicitement. Les identifiants et versions sont vérifiés côté serveur. Les champs scalaires ordinaires restent inchangés. Un template sans `data.contracts` ne voit aucun contrôle supplémentaire.

### 4.2. Persistance proposée (nouvelle migration additive)

Préférer un stockage dédié au fournisseur fiches pendant la transition plutôt que d'assouplir les colonnes SQL obligatoires des anciennes tables. Nom indicatif : `template_fiche_data_bindings`. Un port dédié résout les lignes ; l'application unifie les fournisseurs via une union discriminée, sans deux pipelines complets.

| Colonne | Sens |
|---|---|
| id, organization_id | Identité stable de la configuration, tenant |
| template_version_id, contract_key | Version exacte et contrat déclaré |
| chat_link_id nullable, surface nullable | Défaut d'organisation/version si tous deux NULL ; surcharge si lien + `page` ou `widget` |
| mode | `fiche_model` ou `disabled` ; absence de ligne = héritage |
| model_id nullable | ID UUID stable du modèle dans l'organisation ; obligatoire en mode fiche |
| mapping JSONB | Arbre déclaratif validé ; aucune expression exécutable |
| max_rows | Limite d'exécution explicite |
| enabled / état de publication | Brouillon non exposé ou configuration publiée ; modéliser explicitement sans double sémantique contradictoire avec `disabled` |
| revision, created_by, updated_by, timestamps | Révision monotone et traçabilité |

L'implémentation doit définir un seul état runtime actif : absence/héritage, configuration publiée ou désactivation explicite. Les brouillons ne remplacent jamais une configuration active avant publication. Contraintes uniques partielles : `(org, version, contrat)` pour défaut, `(org, lien, surface, version, contrat)` pour surcharge. FK/contrôles d'appartenance, de version et de surface au moment d'écrire ET de lire ; les contrôles d'intégrité doivent rester vrais après changement de template et suppression de modèle. Un modèle supprimé ne déclenche jamais une substitution automatique par clé homonyme. Préférer blocage explicite de suppression d'un modèle utilisé avec option de désactivation transactionnelle ; une configuration invalide reste fermée. Choisir le prochain numéro de migration libre après fusion des branches (0119 est le dernier fichier dans l'archive auditée).

Le stockage exact, notamment la stratégie de brouillons (état séparé ou publication atomique d'un formulaire local), peut être affiné lors du lot 08.A. Aucun nouveau stockage d'instances ou duplication des données métier.

### 4.3. Précédence pendant la transition

Résoudre pour le tenant, le lien, la surface effective, la version exacte et la clé du contrat :

1. Nouvelle surcharge explicitement publiée du lien/surface (`fiche_model` ou `disabled`).
2. Surcharge SQL historique valide du lien, si aucune nouvelle surcharge n'est définie.
3. Nouveau défaut publié d'organisation/version/contrat (`fiche_model` ou `disabled`).
4. Défaut SQL historique valide de la version, pendant la fenêtre de compatibilité.
5. `DATA_UNBOUND`.

Le choix de préserver une ancienne surcharge SQL au-dessus d'un nouveau défaut évite d'écraser la configuration spécifique d'un lien. L'interface doit l'expliquer et permettre de remplacer explicitement la surcharge. Pour couper SQL, remplacer/désactiver les surcharges historiques, puis les défauts. Un nouveau binding sélectionné mais invalide, désactivé, hors scope ou échouant ne provoque jamais de fallback SQL. Une config brouillon n'entre pas dans la précédence. Réinitialiser une surcharge signifie revenir à l'héritage (avec aperçu de la source effective). Pas de fallback sur un autre canal, une autre version ou un modèle « semblable ».

## 5. Mapping déclaratif de phase 1

### 5.1. Forme supportée

Commencer avec les contrats racine `object` contenant une collection d'objets sous une propriété déclarée, avec éventuellement des propriétés scalaires racine explicitement constantes. Supporter les objets et tableaux enfants issus de champs `fiche` et `tableau_de_fiches`, plus les tableaux scalaires compatibles (`multi`). Un seul modèle racine par ressource. Les contrats qui nécessitent d'autres formes restent en legacy jusqu'à décision séparée ; afficher « forme non prise en charge », jamais une projection approximative.

Arbre de projection fermé (notation proposée) :

- `field` : valeur d'un champ déclaré du schéma courant du nœud ; aucune lecture arbitraire de JSON.
- `meta` : en phase 1, uniquement `id` de la fiche racine, si explicitement mappé ; pas de `organizationId`, `createdBy`, `prospectId`, `conversationId`, `definition` ou autres métadonnées internes.
- `constant` : valeur JSON scalaire conforme à la cible, y compris pour les attributs racine (ex. titre de l'album) et valeurs optionnelles explicitement choisies.
- `object` : correspondance enfant d'un champ `fiche` intégré.
- `array` : correspondance des éléments d'un champ `tableau_de_fiches` intégré ; conserve l'ordre des données. Pas de jointures entre fiches indépendantes en phase 1.
- Ressources `image`/`file` : projection de l'URL résolue en fonction de la nature du champ et de la cardinalité réelle ; pas de clé de stockage brute. Conversion de format contrôlée par les capacités techniques du domaine, pas par un interpréteur métier dans le cœur.

Les chemins de destination sont dérivés du contrat et les champs source choisis dans le modèle. Refuser les clés dangereuses `__proto__`, `prototype`, `constructor`, les chemins inconnus, les cycles, les nœuds non autorisés et les correspondances multiples vers une même cible. Pas de JS, SQL, templates de texte exécutables, expressions, accès réseau ou appels IA. Les suggestions automatiques (même clé/type compatible) sont seulement des suggestions non publiées. Aucune exposition implicite de tous les champs.

### 5.2. Compatibilité des types

| Source | Cibles autorisées en phase 1 |
|---|---|
| text, textarea, select | string ; respecter enum, longueur et format si exigés |
| url, email, date | string ; vérifier le format du contrat ; HTTP(S) pour les URL |
| number | number ; integer seulement si entier exact ; pas de conversion de texte en nombre ni arrondi silencieux |
| multi | array de scalaires compatibles |
| image, file | string URI résolue ou array de strings selon cardinalité ; ne pas sélectionner implicitement le premier fichier |
| fiche | object via projection enfant |
| tableau_de_fiches | array d'objects via projection enfant |

Les types techniques actuels des fiches ne comprennent pas de champ booléen dédié ; ne pas inventer de conversion pour remplir une cible `boolean`. Une constante booléenne explicite est possible. Les unités restent celles des champs ; aucune conversion d'unités implicite. Un mapping ne peut pas écraser une propriété de destination avec un type incompatible.

Vérifier le mapping au moment de l'enregistrer, au moment de publier et au chargement après évolution des modèles. Pour chaque fiche, vérifier la compatibilité entre les champs actuels et les valeurs/snapshots historiques (y compris `definition.subFiches`, `ficheKey`, modèle enfant actuel). Ne pas traiter une ancienne valeur comme un nouveau type ni réinterpréter une clé de champ supprimée/recréée sans vérification. Champ facultatif réellement absent : omettre la propriété ; ne pas fabriquer `null`, chaîne vide ou zéro. Si un champ obligatoire manque ou est invalide, échec typé du document avec chemin d'erreur borné (aperçu administrateur détaillé, sortie publique générique). Aucun filtrage silencieux des fiches invalides.

### 5.3. Exemples pour le contrat Immersive réel (v1)

`library` est lazy, sans inputs, racine `books` obligatoire, maximum 50 livres. Un livre exige `id` (64 caractères max) et `title` (120). `pages` est facultatif, maximum 40 ; chaque page exige `index` entier >= 0 et `text` (2000 caractères max), avec `image` URI et `media_id` facultatifs.

Exemple de configuration conceptuelle, à valider sur les modèles effectivement créés par l'administrateur :

```json
{
  "provider": "fiche_model",
  "contractKey": "library",
  "modelId": "<uuid-modele-livres>",
  "maxRows": 50,
  "root": {
    "collection": "books",
    "item": {
      "id": { "kind": "meta", "key": "id" },
      "title": { "kind": "field", "field": "titre" },
      "pages": {
        "kind": "array", "field": "pages",
        "item": {
          "index": { "kind": "field", "field": "numero" },
          "text": { "kind": "field", "field": "texte" },
          "image": { "kind": "field", "field": "illustration" }
        }
      }
    }
  }
}
```

Le champ `pages` du modèle de livres désigne un modèle de page via `ficheKey`, avec des valeurs embarquées dans l'instance. `numero` doit être un entier réel. L'ID du livre provient de la fiche, pas de la valeur du titre.

`album` est lazy, sans inputs, racine `pages` obligatoire, maximum 100 pages. Chaque page exige `id` ; `title`, `caption`, `text`, `image` et `media_id` sont facultatifs. Exemple avec une fiche par page :

```json
{
  "provider": "fiche_model",
  "contractKey": "album",
  "modelId": "<uuid-modele-pages-album>",
  "maxRows": 100,
  "root": {
    "collection": "pages",
    "constants": { "title": "Notre album" },
    "item": {
      "id": { "kind": "meta", "key": "id" },
      "title": { "kind": "field", "field": "titre" },
      "caption": { "kind": "field", "field": "legende" },
      "text": { "kind": "field", "field": "texte" },
      "image": { "kind": "field", "field": "illustration" }
    }
  }
}
```

`media_id` ne doit pas être rempli avec un ID de fiche : l'ID historique n'a pas la même sémantique. Les deux lecteurs Immersive savent déjà exploiter `page.image` si `media_id` ne résout pas de média. Pas de champ `cover` fictif ajouté au contrat actuel. Les contrats restent strictement identiques.

## 6. Sécurité, permissions et portée

### 6.1. Exposition explicite

La capacité de lire une fiche dans le dashboard ne signifie pas pouvoir publier son contenu auprès d'un visiteur. Le mapping publié constitue une liste d'exposition **positive** des seuls champs projetés, pour un contrat et un périmètre donnés. Une publication doit nécessiter une autorisation serveur spécifique d'exposition des données (capacité à formaliser dans la RBAC existante) et les droits existants d'édition du lien/template et de lecture des modèles/données. Ne pas considérer `links:update` seul ou `visualtemplates:create` seul comme suffisant. Prévoir une capacité dédiée de publication de données visuelles, désactivée pour les rôles personnalisés jusqu'à attribution explicite ; valider les droits organisationnels avec l'équipe avant migration. L'aperçu n'autorise pas la publication.

Lors d'un défaut d'organisation/version, l'interface avertit clairement qu'il peut exposer les champs mappés sur les liens éligibles qui l'héritent. Requiert une confirmation et un droit de publication à cette portée ; pas d'activation en masse par défaut. Pour le lien/surface public, expliquer que les valeurs deviennent lisibles par le visiteur autorisé à charger le template, même si celui-ci ne les dessine pas. La politique `fieldUsage` reste conversationnelle et n'est ni nécessaire ni suffisante pour l'exposition visuelle. Pas d'élargissement automatique depuis le paramétrage conversationnel, ni l'inverse.

### 6.2. Lecture et autorisation à chaque accès

L'organisation, la version et le lien proviennent du contexte serveur authentifié ou du token validé, jamais de champs libres de la requête publique. La surface est validée et doit être autorisée/activée. Réutiliser le prédicat de portée réel des fiches :

- exclure autre organisation, autre modèle, fiche archivée et `scope_mode=none` ;
- `global` : éligible dans son organisation ;
- `inherit` : portée du modèle (`global` ou lien explicitement autorisé) ;
- `restricted` : association de la fiche au lien courant ;
- valeurs inconnues : exclure, sans repli permissif.

Ces règles reflètent le SQL de `listForModelRuntime` de la base auditée. Partager la règle de sélection et tester l'équivalence sans appeler le runtime conversationnel. Les portées n'accordent pas à elles seules le droit d'exposer un champ : projection positive et état publié requis. Aucun accès par `findById` non recontrôlé, aucune traversée de fiches enfants externes. Les enfants intégrés sont des données de la fiche racine, pas des autorisations d'accès à d'autres instances.

Pour les canaux `internal`, ne pas accepter le token public seul. Identifier et réutiliser la garde d'accès interne effective du produit, pour eager, lazy, aperçu et ressources ; tant que ce contrôle n'est pas démontré, le nouveau fournisseur échoue fermé sur ce canal. Si un canal contact/OTP impose une phase d'identification pour les données, la respecter dans les deux modes ; aucune donnée protégée ne doit être injectée en eager avant que la même garde soit satisfaite. Les données explicitement destinées à une page publique avant dialogue restent autorisables comme telles. L'audit du mécanisme d'identification concret est une tâche préalable, pas une garantie déjà vérifiée.

Les `inputs` restent validés contre le contrat, mais ne deviennent pas des filtres libres en phase 1. Les contrats qui ont besoin d'inputs pour choisir un sous-ensemble ne sont pas migrés en ignorant leur sémantique. En phase 1, prendre en charge les contrats sans inputs (dont Immersive) ; rejeter un mapping de contrat avec inputs tant qu'une politique déclarative compatible n'existe pas.

### 6.3. Ressources binaires

Le contrat JSON doit rester compatible avec `format: uri` (URL absolue HTTP(S) dans le validateur réel). Pour un fichier interne, construire une URL sur une origine CMS publique de confiance configurée côté serveur, jamais à partir d'un en-tête Host arbitraire. Refuser les URI actives, protocol-relative, URLs dashboard privées, clés de stockage et références étrangères. Les URL externes HTTP(S) restent des références ; aucune récupération réseau au backend (pas de SSRF). Respecter les restrictions réseau des templates.

Réutiliser les composants neutres de résolution et lecture (`ficheResourceForField`, locator, `readFicheResource`, `ficheResourceResponse`), pas la règle conversationnelle de `/api/chat/source-resource`. Introduire une capability de ressource visuelle distincte avec namespace de signature dédié, liée à organisation/lien/surface/version/contrat/binding/révision, fiche, chemin source original (indices d'enfants), digest de la référence, extension si pertinente et expiration. Le chemin doit désigner exactement la valeur mappée et autorisée, pas n'importe quel fichier de l'organisation. À chaque GET/Range, recharger le lien et le binding effectif, vérifier leur état, les droits, l'identification requise, la portée actuelle, le champ encore projeté et la référence/digest courante. Ne pas générer un jeton pour un fichier refusé ; en phase 2 revalider les conditions d'éligibilité (et la limite de la sélection si elle constitue une restriction de publication). Une désactivation, modification de mapping ou archivage invalide les accès futurs. Tester également les collisions de signature entre les usages conversationnel et visuel.

Conserver les protections HTTP du lot 04-ter (MIME natifs, sandbox/CSP, nosniff, Range, opaque en téléchargement direct, CORS limité au transport par capability). Les ressources internes non destinées au public exigent une garde/session appropriée : ne pas transformer une route privée en capability publique partageable sans décision d'autorisation explicite. En phase 1, si l'accès aux fichiers d'un canal protégé ne peut pas être assuré, refuser ce parcours plutôt que l'exposer. Pas de nouvel accès S3 direct pour le template.

TTL proposé : au plus 1 heure (aligné sur la durée actuelle de `signedSourceResourceUrl` conversationnelle), sans cache HTTP public. Le SDK ne promet pas une URL éternelle. Pour une session longue, permettre un rechargement contrôlé du contrat après expiration/échec de ressource, sans boucle de retry ni rafraîchissement de la scène 3D ; déterminer le comportement lors de la validation Immersive. Ne pas journaliser les signatures, les URL complètes ou les données privées.

## 7. Dynamisme, limites et cache

- En phase 1, **pas de cache serveur de résultat pour `fiche_model`** : relire à chaque appel `load`, et à chaque construction eager d'un nouveau contexte autorisé. Les contrats lazy ne sont pas chargés avant que le template les demande. Le template peut conserver un état local pendant un montage ; aucun push ni rafraîchissement temps réel implicite.
- Pas de recherche sémantique, d'embeddings, de scoring, de génération IA ou de rechargement des sources conversationnelles.
- Limite effective racine = min(limite du binding, `maxItems` du contrat si déclaré, plafond serveur 1000 hérité). Valeur proposée si absente : 200. Port de lecture bornée `limit+1` en base, après portée/filtres, ordre stable `created_at,id`. Une racine dépassant la limite est tronquée de manière déterministe et `meta.truncated=true` ; une contrainte `minItems` non respectée entraîne une erreur de validation. Enfants : respecter `maxItems` ; si une collection excède ce maximum, refuser le document (pas de pages manquantes en silence). Les bornes de profondeur et de nombre de nœuds restent celles du contrat et du domaine ; ajouter un budget global de projection (par exemple 20 000 nœuds) et confirmer en test de charge. Les bornes de locators de ressources doivent être compatibles avec les collections visuelles, sans élargir les bornes du protocole conversationnel.
- Limites proposées en reprenant ADR 0026 : JSON final UTF-8 <= 1 Mio (plafond absolu), eager <= 64 Kio par contrat. Dépassement => `DATA_LIMIT`, sans retour partiel non validé. Timeout DB / exécution globale borné (base de départ 2 s de lecture DB ; préciser budget global et concurrence dans lot 08.B). Ne jamais charger toute une table puis limiter en mémoire ; mesurer aussi les coûts de gros champs et du JSON imbriqué. Le limiter existant de `/api/chat/data` reste actif ; l'eager et les previews doivent disposer de budgets équivalents.
- `validateDataValue` valide **la sortie finale après résolution des URI**. Le contrat reste la référence même si le modèle est valide. Un résultat vide autorisé se distingue d'une erreur. Ne pas inclure des fiches ou métadonnées entières dans la réponse.
- Audit existant conservé : organisation, lien, version, contrat, ID de binding, durée, nombre de lignes, taille, issue, code. Ajouter discrimination de fournisseur et surface par évolution additive du port et de la table si nécessaire ; pas de contenu ni de valeurs de filtre. `generatedAt`, `revision`, `cached=false`, `truncated` conservent leur sémantique.

Le cache SQL historique est un risque transversal : sa clé actuelle omet le lien, la surface et les valeurs effectivement résolues depuis les paramètres. Corriger l'isolation des entrées SQL (inclure au moins contexte autorisé lien/surface/version et paramètres effectifs avant lookup) dans un correctif isolé de 08.B, sans changer le résultat métier des requêtes. Désactiver le cache si la dépendance complète n'est pas déterminable. Avant un cache fiche ultérieur, prévoir révisions de données et autorisations, portée, filtres normalisés, versions des modèles/contrats, TTL des ressources et invalidation multi-instance fiable ; réévaluer les droits avant toute lecture de cache. Ne pas annoncer cette optimisation dans la première version.

## 8. Phase 2 — Conditions déclaratives (après validation de la phase 1)

Un mapping peut recevoir une liste de conditions AND explicites sur des champs simples du modèle racine (pas sur des expressions arbitraires ni des sous-collections). Opérateurs proposés : `eq`, `neq`, `in` sur valeurs scalaires compatibles ; `lt`, `lte`, `gt`, `gte` pour nombres/dates ; `is_set` et `is_empty` avec sémantique stricte documentée. Limite proposée : 10 conditions et 20 valeurs pour `in`. Aucun `LIKE`/regex libre, OR imbriqué, jointure ou exécution de code en première itération.

```json
{
  "conditions": [
    {"field": "statut", "operator": "eq", "value": {"kind": "literal", "value": "publie"}},
    {"field": "langue", "operator": "eq", "value": {"kind": "param", "key": "langue"}}
  ]
}
```

La valeur provenant d'un paramètre d'affichage est résolue par le serveur à partir du canal courant et de la configuration enregistrée ; jamais d'un `body.params` public. Limiter les sources à des paramètres scalaires déclarés compatibles. Valeur absente/invalide => échec fermé et erreur explicite, jamais suppression automatique du filtre. Définir les comportements absence/NULL/chaîne vide, notamment `neq` ne doit pas élargir une sélection en incluant un champ absent. Les opérateurs numériques refusent les valeurs historiques non numériques ; les dates sont normalisées selon la règle documentée. Les conditions filtrent le périmètre déjà autorisé avant `LIMIT`, via un compilateur de prédicats SQL paramétrés internes (clés validées, paramètres de valeurs), ou un port équivalent ; jamais concaténation d'expressions utilisateur. Les entrées SDK dynamiques, OR et jointures restent hors périmètre de cette phase. Toute utilisation de conditions comme restriction de publication est vérifiée également par l'accès aux fichiers.

## 9. Administration, aperçu et évolution des versions

Dans les paramètres d'affichage du lien, section « Données dynamiques » par surface : contrat, source effective (héritée / SQL historique / modèle / désactivée), modèle accessible, champs cibles requis et optionnels, correspondance compatible, limites, aperçu de JSON/projection et de la forme, puis publication. Un éditeur de défauts par organisation/version reste accessible dans l'administration du template, avec le même composant déclaratif. Un défaut ne doit jamais être créé silencieusement en ouvrant un écran.

Prévisualiser avec un lien réel autorisé (ou un contexte brouillon tenant/surface contrôlé), pas une lecture arbitraire de toutes les fiches. En création sans lien persisté, une portée liée au futur lien ne peut pas être validée pleinement : proposer un aperçu de schéma ou des données fictives clairement identifiées ; valider la projection dans le lien réel avant activation. Pour un aperçu de modification, les paramètres et mappings non sauvegardés peuvent être soumis à un endpoint authentifié dédié, borné et sans publication ; aucune fuite de brouillon dans les réponses publiques. `TemplateHost` en mode preview doit disposer des snapshots lazy nécessaires via ce mécanisme ou via injection d'un aperçu autorisé, plutôt que d'appeler un token public sur une config non enregistrée. Pas de réutilisation du cache public ni de jetons publics pour les données de brouillon. Les fonctions de prévisualisation ne contournent pas les permissions.

Conserver les paramètres visuels dans les mécanismes V2 existants ; ne pas coupler le fournisseur aux régions d'inspection ni à un nom de template. La sauvegarde du lien, de la surface et de la sélection doit être transactionnelle ou faire l'objet d'une publication atomique avec conflit de révision et état sûr. Changer de version de template ne copie aucun binding automatiquement : proposer une copie validée si contrat identique/compatible, puis publication explicite. Pour les changements de modèle, revalider les projections ; un contrat invalide ne revient pas au SQL.

## 10. Migration et retrait progressif de SQL

1. Inventorier les bindings défaut/variantes, surcharges et audits par environnement, sans exporter le SQL ni les valeurs dans des journaux non autorisés. Recenser aussi les autres consommateurs des vues, du rôle, des credentials et du pool dédié. Distinguer « aucune config » de « aucune config active ».
2. Introduire le nouveau fournisseur en migration additive et compatibilité legacy. Aucun backfill automatique d'une requête arbitraire : SQL peut contenir agrégats, conditions, jointures, conversions, ordre ou projection non représentables en phase 1.
3. Pour un contrat non configuré, créer un mapping depuis zéro ; ne pas inventer une migration. Pour un contrat SQL existant, configurer un mapping brouillon en parallèle, comparer le résultat et la portée par lien/surface et vérifier les ressources. Si non équivalent, conserver l'ancien fournisseur et documenter l'écart.
4. Basculer explicitement chaque source, conserver le legacy pour un rollback administré ; désactiver les surcharges restantes. Les anciennes APIs et l'éditeur `/templates-visuels/{id}/donnees` restent disponibles pendant la transition. Afficher l'état déprécié, ne plus proposer SQL comme option normale de nouveau projet (contrôle serveur de création avec politique d'exploitation transitoire). Pas de suppression d'un binding ou d'une vue au déploiement de phase 1.
5. Quand l'inventaire et l'observation sur la fenêtre de transition montrent zéro usage nécessaire, et après sauvegarde/validation de restauration, rédiger un ADR de retrait : supprimer les routes/contrôles legacy, les exécuteurs, le rôle/pool et les tables/vues uniquement sans dépendants. Conserver les audits selon politique de rétention. Ne pas supprimer le schéma de lecture uniquement parce que la préproduction n'a pas de ligne active.

Rollback : arrêter les nouvelles publications et le fournisseur par configuration d'exploitation ; restaurer une sélection legacy explicitement validée au cas par cas, sans fallback automatique après erreur ou désactivation. Conserver les tables nouvelles lors d'un rollback de code, éviter les migrations destructives. Un binding nouveau sans équivalent SQL reste indisponible en rollback ; l'interface doit le signaler avant bascule.

## 11. Adaptation Immersive et non-régressions

Le manifeste `template-kit/template-immersive/onirtech.template.json` (4.46.0) définit les deux contrats v1 lazy, sans inputs. Les méthodes `#maybeLoadLibrary` et `#maybeLoadAlbum` dans `src/index.js` de ce template chargent chaque ressource une fois ; `ui/library.js` et `#entries()` savent utiliser `page.image`. Le nouveau fournisseur devrait donc fonctionner sans modification métier du manifeste et sans recréer la scène. Vérifier toutefois trois limites d'expérience :

- une bibliothèque vide réussie doit être distinguée de l'absence de binding (le code actuel ne conserve pas `books=[]`) ; un album vide `pages=[]` doit rester vide ;
- le repli historique sur la médiathèque peut masquer une désactivation ou une erreur et doit être conservé uniquement dans le cas de non-configuration legacy prévu, via des sources indépendamment autorisées. Ne pas le déclencher pour contourner `DATA_DISABLED`/`DATA_UNAUTHORIZED`/contrat invalide ; tester la décision explicite sur les cas d'erreur ;
- réinitialiser correctement l'état des données au vrai changement de lien/version/remontage, ignorer les réponses obsolètes et prévoir un rechargement contrôlé des ressources expirées si nécessaire. Ne pas recharger à chaque rendu ou enrichissement conversationnel.

Adapter seulement ces points si les tests le nécessitent, sans toucher à la géométrie, aux shaders, à l'avatar, au composer ou au tableau conversationnel. Toute modification de package nécessite version/SRI/packaging officiel ; ne pas réutiliser un numéro déjà publié. Starter, Natural World, Nutriva et Puzzle ne sont pas à migrer dans ce lot (réutilisation future du mécanisme).

## 12. Conséquences et critères d'acceptation

Bénéfices : une source de vérité, absence de SQL libre pour les nouveaux usages, mapping réutilisable, mise à jour des contenus sans rebuild, sécurité positive par champ et architecture indépendante du métier. Coûts : édition de mapping, validation des snapshots historiques, nouveau fournisseur et route de ressources, transition et contrôles de cache. Limites assumées : une racine, enfants intégrés, sans jointures, sans IA, sans pagination SDK nouvelle, sans cache fiche ni filtres en phase 1.

La phase 1 est acceptable lorsque :

- Immersive charge `library` et `album` depuis des modèles différents de ses noms de contrat, sans compte SQL lecteur ni vue métier dédiée ;
- modifier une fiche est visible à un nouveau chargement ; une collection vide est correctement traitée ;
- les champs non mappés, hors portée, archivés et tenant étranger sont absents, sans fuite par cache, aperçu, eager ou fichier signé ;
- la sortie est strictement conforme au contrat ou produit une erreur typée, jamais un JSON improvisé ;
- les anciennes configurations SQL encore nécessaires continuent de fonctionner et la transition est réversible ;
- aucun usage conversationnel ni template sans `data` ne régresse ;
- les tests d'intégration PostgreSQL, HTTP et navigateur préproduction passent, dont absence totale de compte lecteur et scénario 3D réel.

L'ADR ne constate aucune exécution de ces nouveaux tests. Il constitue une proposition de conception fondée sur l'inspection statique de l'archive ; la validation des choix de sécurité, de persistance et de migration précède leur implémentation.


## Complément d'implémentation 08.B1 — 5 décembre 2026

Le socle est livré sans branchement au Host, sans API d'administration et sans publication automatique. Les contrôles d'identification et la permission dédiée restent à valider dans 08.A avant toute activation publique. L'inventaire SQL préproduction reste à effectuer par l'exploitant. Le lot 08.B1 est délibérément testable avec des fixtures et un port de résolution binaire injecté ; il ne permet pas encore à Immersive de charger un nouveau binding en production.

- Migration additive `0120_template_fiche_data_bindings.sql` : stockage des configurations publiées uniquement, absence de ligne = héritage, `disabled` explicite, aucun backfill, FK bloquante sur le modèle racine. Les brouillons et la publication atomique (avec contrôle de révision) seront traités dans C. Pas de nouvelle route d'écriture dans B1. Les surcharges sont liées à une version explicitement épinglée du canal ; les canaux à version implicite devront être résolus et épinglés par le service de publication.
- `model_version` fixe la révision de schéma validée pour le mapping. Les nœuds `object` / `array` ajoutent `modelId` et `modelVersion` (UUID et révision du modèle enfant). Ce sont des métadonnées serveur, non des données retournées. Une édition de schéma racine ou enfant invalide le mapping jusqu'à revalidation ; les changements de valeurs des instances ne changent pas cette révision. Choix volontairement conservateur pour éviter la réinterprétation silencieuse de données après évolution du modèle.
- Les nouveaux snapshots créés par `resolveFicheDefinition` conservent l'identité et la version du modèle à chaque niveau. Les snapshots anciens sans identité sont acceptés seulement si clé, types, contraintes pertinentes et date de création sont compatibles ; la date protège contre une recréation du modèle après création de la fiche mais ne constitue pas une preuve d'identité historique complète. Une suppression/recréation de champ à l'identique ne peut pas être détectée de manière certaine sans identifiant immuable par champ. Pas de migration automatique des snapshots.
- Le port de lecture reprend le prédicat `listForModelRuntime`, extrait sans modifier ses conditions. Lecture par ID du modèle, contrôle tenant/lien, `REPEATABLE READ READ ONLY`, `statement_timeout` 2 s par requête SQL, tri stable et `limit+1`. Le budget d'entrée cumulé de 8 Mio (y compris snapshots et ligne sentinelle) est contrôlé en base avant retour des JSON. Une sentinelle volumineuse peut donc provoquer `DATA_LIMIT` plutôt qu'une troncature. Ce budget limite le transfert vers Node mais pas le travail interne PostgreSQL. Les limites globales de temps et de concurrence restent à établir dans B2.
- Le compilateur refuse les contrats avec inputs, les cibles inconnues, les métadonnées non autorisées, les cycles de modèle et les champs de types incompatibles. Ressources : URI absolue HTTP(S) uniquement, résolveur injecté obligatoire pour `image`/`file`. Aucun jeton visuel ni endpoint binaire nouveau avant B2. Une valeur absente est omise, `null` explicite est invalide. Plafonds : 3 niveaux enfants, 500 nœuds de mapping, 32 modèles enfants distincts, 20 000 nœuds de sortie, 1 Mio lazy / 64 Kio eager. Comptage intermédiaire conservateur, puis validation exacte du JSON final. Aucune IA, aucun cache, aucun filtrage métier en mémoire.
- Les anciennes surcharges SQL sont prioritaires sur le nouveau défaut, comme prévu. Une surcharge sélectionnée mais invalide échoue fermée ; aucune réactivation implicite d'un défaut SQL. Les autorisations de contexte du lien et de la surface sont un prérequis du futur appel B2 ; le port seul ne constitue pas une API publique. La résolution effective doit être revalidée avant chaque accès public et avant chaque GET binaire.
- Les tests PostgreSQL de la migration et des contraintes sont ajoutés mais restent à exécuter. Le test local utilise les vrais schémas d'Immersive et un résolveur factice, sans requête réseau. La revue de la concurrence, le parcours des canaux non anonymes et les tests de charge sont des gates de B2/C. Aucune promesse de fonctionnement end-to-end à ce stade.

### Complément de stabilisation (06 décembre 2026)

La surface effective (page/widget) choisie par le Host est propagée à la résolution
lazy et eager ainsi qu'aux signatures des ressources. La lecture d'une ressource
réutilise le résolveur de binding effectif (surcharge, désactivation, défaut),
contrôle le lien actif/non expiré, l'organisation non suspendue, le canal public
actif, la version courante et le contrat. Les endpoints publics refusent les
canaux `internal` : le parcours d'assistant interne fournit actuellement un
jeton vide et nécessitera une API authentifiée distincte pour les données
visuelles. Ne pas contourner cette protection avec un jeton public.

Les signatures `template-resource-v2` incluent l'identité et la révision du
binding ; les anciennes capacités v1 deviennent invalides au déploiement. Un
rechargement du template les renouvelle. Aucun changement du SDK ni des autres
familles de signatures. La restitution revalide la projection complète, y
compris les conditions et la limite effective (sans la fiche sentinelle
`limit+1`). Un fichier n'est autorisé que si sa référence exacte apparaît dans
le JSON final. Ce choix conservateur conserve une lecture bornée par requête de
ressource, y compris pour Range ; il ne constitue pas une optimisation du coût
DB ou CPU. Mesurer le coût sur des bibliothèques et albums réels avant de concevoir
une lecture ciblée équivalente. La révocation concurrente au milieu d'une requête
n'est pas atomique avec l'envoi des octets ; une requête ultérieure revalide les
autorisations. Les règles de transport HTTP et CORS restent inchangées.

L'API `fiche-data-bindings` fournit également les contrats. L'éditeur ne consulte
plus l'API SQL supprimée. Les republications transmettent la révision de la
surcharge exacte (0 si héritée ou absente), puis actualisent la révision locale ;
un conflit est signalé par HTTP 409. L'éditeur ne réutilise pas les valeurs d'une
autre surface/version pendant un changement de sélection.
