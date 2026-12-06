# 0162. Export et import JSON d’un modèle de fiche

- **Statut** : Proposé
- **Date** : 2026-12-06
- **Référence** : ADR-0140, ADR-0147, ADR-0157

## Contexte

Les modèles de fiches sont devenus la structure centrale des données et des
sources de templates. Il manque un moyen simple de :

- sauvegarder un modèle hors de la base ;
- le transférer entre environnements ;
- préparer des jeux de modèles de test ;
- partager un modèle entre organisations sans exposer les données.

Un export SQL ou un dump de base serait inadapté : il contient des identifiants,
des données métier, des liens de chatbots et des éléments propres à un tenant.

## Décision

Introduire un format JSON portable et versionné.

### Format

```json
{
  "format": "onir.fiche-model-bundle",
  "formatVersion": 1,
  "exportedAt": "2026-12-06T00:00:00.000Z",
  "rootKey": "livres",
  "models": [
    {
      "key": "livres",
      "label": "Livres",
      "description": "",
      "intent": "",
      "fields": [],
      "statuses": [],
      "renderTemplate": "# {{titre}}",
      "instructions": "",
      "retrieval": {},
      "defaultScopeMode": "global"
    }
  ]
}
```

Le bundle contient :

- le modèle racine ;
- ses modèles dépendants référencés par `ficheKey` ;
- les définitions de champs ;
- les statuts ;
- le template de rendu ;
- les instructions ;
- la stratégie de récupération ;
- la permission par défaut portable.

### Ce qui n’est jamais exporté

- l’identifiant interne du modèle ;
- l’organisation ;
- les données des fiches ;
- les catégories de fiches ;
- les identifiants de chatbots ;
- les dates de création/modification ;
- les secrets ;
- les versions de modèle.

### Import

L’import crée de nouveaux modèles avec :

- de nouveaux identifiants ;
- une version `1` ;
- le statut `custom` ;
- les clés du bundle conservées.

Le bundle est atomique : tous les modèles dépendants sont créés, ou aucun.

### Conflit de clé

Par défaut :

```text
clé existante → import refusé
```

L’UI permet de renommer la clé avant import. Aucun écrasement silencieux.

### `ficheKey`

Les références entre modèles utilisent `ficheKey`, jamais les UUID internes.

À l’import :

- chaque `ficheKey` doit exister dans le bundle ;
- les cycles sont refusés ;
- un bundle incomplet est refusé.

### Permission par défaut

- `global` et `none` sont exportables ;
- `restricted` n’est pas portable tel quel : les chatbots cibles sont propres à
  l’environnement.

À l’import d’un modèle `restricted`, l’utilisateur doit choisir les chatbots
autorisés, ou le modèle est importé en `none` avec un avertissement explicite.

## API proposée

```text
GET  /api/fiches-collecte/[id]/export
POST /api/fiches-collecte/import
POST /api/fiches-collecte/import?dryRun=1
```

L’export renvoie un fichier JSON téléchargeable.

L’import :

- valide le JSON ;
- vérifie les tailles et nombres ;
- vérifie les clés ;
- vérifie l’arbre des dépendances ;
- vérifie les champs et types ;
- vérifie la permission de création ;
- exécute une transaction.

## UI proposée

### Export

Menu d’une carte de modèle :

```text
Exporter le modèle
→ fichier .fiche-model.json
```

### Import

Bouton à côté de **Nouveau modèle** :

```text
Importer un modèle
→ fichier JSON
→ aperçu
→ conflits éventuels
→ confirmer
```

L’aperçu affiche :

- modèle racine ;
- dépendances ;
- nombre de champs ;
- conflits de clé ;
- avertissements de portée ;
- bouton **Importer**.

## Sécurité

- permission `fiches_collecte:create` ;
- pas d’injection d’identifiants ;
- pas de données métier ;
- validation stricte du schéma ;
- limite de taille et de nombre de modèles ;
- transaction atomique ;
- aucun écrasement de modèle existant.

## Hors périmètre

- export des fiches ;
- export des catégories ;
- export des chatbots ;
- import automatique dans un template ;
- synchronisation bidirectionnelle ;
- migration de modèles système verrouillés.

## Conséquences

- Nouveau format JSON public de modèle ;
- deux routes API ;
- un export par modèle ;
- un import atomique avec aperçu ;
- tests de round-trip, conflits, dépendances et permissions.

## Complément de stabilisation (06 décembre 2026)

Les portées restreintes (modèle ou permission par défaut) sont exportées en
`none` et assorties d'un avertissement, sans identifiants de chatbots. À l'import,
seule une portée `global` explicitement déclarée autorise les nouvelles fiches
par défaut ; `none`, `restricted` ou l'absence de valeur sont ramenées à `none`,
avec avertissement visible dans l'aperçu. Cela ne réattribue pas automatiquement
les droits de l'organisation source et n'importe aucune instance. Les modèles
existants ne sont pas modifiés.

Le graphe est validé avant écriture, y compris pendant le dry-run : clés
canoniques, dépendances présentes, cycles interdits et limite de 20 modèles.
La création utilise un port `createBundle` exécuté par PostgreSQL dans une seule
transaction pour les modèles, leurs versions et leurs réglages. Les conflits de
clé concurrents provoquent le rollback complet. La limite d'import de 1 Mio
est calculée en octets UTF-8. La configuration de récupération par défaut
historique (index vide) reste un défaut ; les réglages exploitables sont
normalisés avant écriture. Le résultat contient les entités après configuration.
