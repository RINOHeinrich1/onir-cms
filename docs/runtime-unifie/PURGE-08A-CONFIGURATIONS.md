# Lot 08.A — conversion contrôlée des configurations historiques

Base de développement : `0b1e0c7`. Opération de données ponctuelle, indépendante des patchs de suppression du runtime. Ne pas la lancer automatiquement au démarrage ni pendant le déploiement de production en cours.

## Décisions proposées à valider avant toute écriture

- `dataSources.models` est la cible. Un objet `models`, même vide, identifie un snapshot déjà unifié : il est laissé intact.
- Convertir tous les snapshots historiques, pas seulement les dernières versions. Conserver les IDs, numéros de versions, missions, prompts, définitions de collecte, pointeurs et références des conversations. L'écriture ne porte que sur `information_sources`; ses autres propriétés et les colonnes historiques restent en place jusqu'à la purge du runtime. Aucun changement du schéma, du cache ou des stratégies de recherche.
- Une sélection `selected` vide reste vide. Les identifiants historiques sont résolus dans le même modèle et la même organisation, dédupliqués sous leur ID canonique. Ne jamais ajouter des fiches restreintes implicitement. La portée runtime existante reste obligatoire.
- Attention : l'adaptateur `pgUnifiedConnaissanceRepository` / `pgUnifiedMediaRepository` du commit de référence transforme `globalIds=[]` en `null`. Le rapport expose les différences de **population éligible** dans cette version, pas une mesure des résultats de l'IA, ni une preuve du comportement de l'ancienne image de production. Comparer les chatbots concernés à l'ancienne version réellement déployée avant de valider la conversion. Les occurrences peuvent compter plusieurs fois la même fiche dans plusieurs snapshots.
- Sources historiques standard : `connaissances` (`titre`, `contenu` : contexte), `photos` (`libelle`, `description`, `fichier` : contexte et source), `liens` (`libelle`, `description`, `url` : contexte et source). Aucun autre champ n'est implicitement exposé. La compatibilité de restitution des médias de Starter est à tester. Les titres des connaissances ne sont pas publiés par défaut, conformément au convertisseur de l'éditeur du lot 07.
- Les modes `illustration` / `on_demand` deviennent la récupération et restitution génériques immédiates avec sélection finale existante. Ce n'est pas une équivalence exacte : les limites historiques de médias/connaissances sont remplacées par les réglages des modèles et les plafonds génériques. Pas de mode différé imposé, notamment pour Search V2. Pour l'illustration, respecter les flags du lien et l'intersection des sélections enregistrées (`information_sources.medias.selection` et `data_selection` réellement lu par l'ancien endpoint). Toute réduction doit être revue.
- Pour les outils historiques `fiches` / `search_tool`, ne conserver que les modèles existants explicitement sélectionnés. Les modèles inconnus sont signalés, pas créés. Pas de réimplémentation du tri, de la rotation, du comptage ni de la pagination historiques. Les politiques non standard de statut/tri bloquent l'application. Un modèle arbitraire exige une politique explicite de champs racine scalaires validée par l'opérateur : aucun fichier, image, champ composé ou champ inconnu n'est ajouté par défaut. En cas de recouvrement avec une source standard, préserver la sélection et la politique standard plus restrictives et signaler le recouvrement.
- Le runtime générique applique la portée des fiches, contrairement à certains anciens outils dont le SQL filtrait par organisation/type/statut. Vérifier les différences de population et la pertinence des champs proposés sur les quelques configurations concernées. Ne pas affaiblir la portée pour préserver un ancien comportement.
- Les configurations invalides, les `modelSources` historiques (aucun dans l'audit), les missions avec `information_sources` absent, les IDs introuvables et les modèles standards absents ou incompatibles bloquent l'application entière. Une mission `inform`/`hybrid` sans modèle actif après conversion bloque également. Résoudre les cas à part et refaire la simulation; ne pas contourner un blocage par activation globale.

## Exécution sur une copie restaurée après les migrations 0111–0130

À la racine du dépôt (Node 22, dépendance `pg` installée, `DATABASE_URL` pointant vers la copie isolée) :

```sh
node --test scripts/legacy-source-conversion.test.mjs
node --env-file=.env scripts/migrate-legacy-source-configs.mjs > /tmp/onir-08a-review.json
```

La commande sans `--apply` ouvre une transaction PostgreSQL `REPEATABLE READ READ ONLY`, ne lit pas les valeurs des fiches et fait un `ROLLBACK`. Le rapport liste les références hashées, les modes, les nombres de fiches éligibles, les politiques de champs proposées, les avertissements et les blocages. Ne pas publier les clés techniques de modèles/champs si elles sont sensibles. L'empreinte inclut l'état des configurations, des modèles et les métadonnées des fiches, sans afficher leurs IDs ni leurs contenus.

Pour les anciens outils de recherche, créer localement un fichier JSON de politiques après revue des champs historiquement accessibles et du schéma actuel. Exemple fictif (la référence réelle vient du rapport) :

```json
{
  "0123456789abcdef": {
    "produits": { "nom": "context_and_source", "prix": "context" }
  }
}
```

Une politique vide `{}` est autorisée explicitement et n'expose aucun champ. Les champs non mentionnés sont exclus. Ne pas donner de nouveaux droits en s'appuyant seulement sur le schéma actuel. Relancer :

```sh
node --env-file=.env scripts/migrate-legacy-source-configs.mjs \
  --tool-policies /tmp/onir-08a-policies.json > /tmp/onir-08a-review.json
```

### Matérialisation explicite des sélections vides

Une liste d'approbation séparée peut matérialiser, pour des configurations explicitement approuvées, les IDs réellement visibles avant conversion dans `ficheIds`. Le format est :

```json
{
  "<empreinte-config>": ["connaissances"]
}
```

La commande est :

```sh
node --env-file=.env scripts/migrate-legacy-source-configs.mjs \
  --materialize-empty /tmp/onir-08a-materialize.json
```

Sans ce fichier, une sélection `selected` vide reste vide. Avec une configuration approuvée, la conversion conserve `mode=selected` et remplit uniquement les IDs éligibles selon la portée, les restrictions et l'archivage existants. Elle ne produit jamais `mode=all`. Toute configuration non listée reste vide. Le rapport émet `selected_empty_materialized:<modèle>` et ne doit pas être appliqué sans revue des populations.

Le rapport doit être approuvé (y compris les différences de population, de restitution et de plafonds), `blocked=0`. Si les sélections historiques vides correspondent à un besoin réel de données restreintes, il faut une décision explicite et une correction contrôlée de la sélection avant conversion, pas une réparation automatique. Les cas bloqués ne sont jamais convertis partiellement.

## Application volontaire, après revue et sauvegarde

1. Fenêtre de maintenance, arrêter les applications et workers, aucune écriture concurrente. Prendre un dump restaurable.
2. Désactiver les caches et préparer la purge de `config:<org>:<id>` **sur tous les nœuds** (L1/L2). Les snapshots sont exceptionnellement modifiés en place; leur cache non versionné n'est pas invalidé de façon fiable par la seule révision `link-config`.
3. Relancer la simulation dans l'environnement cible. Utiliser uniquement son empreinte approuvée; avec les mêmes arguments de politiques :

```sh
node --env-file=.env scripts/migrate-legacy-source-configs.mjs \
  --tool-policies /tmp/onir-08a-policies.json \
  --apply <empreinte-approuvee> --maintenance-confirmed
```

Omettre `--tool-policies` s'il n'y a aucun outil nécessitant une politique. Le flag maintenance est une attestation opérateur, pas une vérification automatique des processus. L'application recalcule le plan sous transaction `SERIALIZABLE` avec verrouillage des tables pertinentes, refuse les changements d'empreinte ou tout blocage, et écrit tous les snapshots historiques ou aucun. Le trigger `0129` invalide les clés versionnées `link-config`; il ne remplace pas la purge du cache immuable.

4. Purger/changer le namespace des caches locaux, redémarrer tous les processus, vérifier le runtime avant de les réactiver.
5. Refaire la simulation et l'audit du lot 07 : zéro configuration historique, IDs/versions/pointeurs/références identiques et snapshots déjà unifiés intacts. En préprod et copie de production, tester les missions collect/inform/hybrid, les réponses texte, les photos/liens Starter, les modèles personnalisés, les sélections vides, les refus d'accès, les deux chemins de sélection et Search V2. Vérifier les anciens messages et les références conservées. La restauration pré-migration est le rollback (avant reprise des écritures).

Ne pas lancer le lot 08.B tant que ces validations ne sont pas acquises. Aucun retrait des anciens lecteurs/endpoints dans ce lot. Les tests Node couvrent la conversion pure; exécuter en plus les contrôles PostgreSQL, Vitest, Biome et build dans le projet.
