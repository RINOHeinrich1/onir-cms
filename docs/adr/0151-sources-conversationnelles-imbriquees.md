# ADR 0151 — Composition des sources conversationnelles (lot 03)

- Statut : Proposé, implémentation à challenger.
- Prérequis : ADR 0083, 0148, 0149 (et complément 02.A), 0150.

## Contexte

`FicheCollecte.fields` contient les champs `fiche` et `tableau_de_fiches` et leur
`ficheKey`. Selon l'ADR 0083, les valeurs sont respectivement un objet et une
liste d'objets intégrés à `Fiche.data`. Ce ne sont ni des IDs d'instances ni des
instances enfants à rechercher séparément. Le contrat conversationnel v1 ignorait
ces valeurs. Le lot 03 préserve leur composition jusque dans le SDK.

## Décisions

### Contrat et versionnement

Une sous-fiche est un `SourceObject = { modelKey, label, fields: SourceField[] }`,
sans `id` artificiel. Un champ `fiche` contient un `SourceObject` ; un champ
`tableau_de_fiches` contient un `SourceObject[]`. Les autres types conservent
leurs valeurs scalaires ou listes de chaînes. La racine garde son `id` réel.
La projection parcourt les schémas actuels des modèles de l'organisation déjà
chargés par le runtime ; un enfant est résolu par `ficheKey`. Elle ne récupère
aucune instance enfant, ne suit aucun identifiant fourni par une valeur et ne
sérialise pas les objets métier bruts. Les données de composition appartiennent
à la fiche racine et restent soumises à sa portée ; la configuration et la portée
des instances autonomes du modèle enfant ne sont pas des permissions sur ces
valeurs incorporées. La même sous-fiche peut être utilisée dans plusieurs branches.
Un schéma absent, une forme incorrecte, un cycle ou un dépassement des limites
est ignoré localement ; les autres champs/lignes valides sont conservés.

Les blocs persistés `conversation_sources` v1 restent lisibles. Les nouveaux
blocs contenant une composition sont écrits en v2 ; un bloc entièrement plat
reste v1. Le DTO extrait toujours `message.sources` et ne livre jamais le bloc
interne. La forme de `TemplateMessage` et le protocole Host ne changent pas ;
l'union `SourceFieldValue` du SDK est élargie. Un consommateur natif écrit contre
v1 et supposant uniquement des valeurs scalaires doit être adapté avant d'activer
ces politiques de composition. Aucun template externe n'est modifié dans ce lot.
Le futur ADR de migration des templates décrira le rendu récursif complet.

### Politiques d'exploitation

La configuration du modèle racine porte les chemins de schéma (sans indices de
ligne), par exemple `variantes` et `variantes.couleur`. Les segments désignent
les noms des champs déclarés, pas les clés de modèles. Chaque ancêtre doit être
autorisé. `excluded` domine, puis `context`, puis `context_and_source` : un enfant
public sous un parent `context` reste limité au contexte IA. Un enfant absent de
la politique explicite est exclu. Cela vaut également pour les nouveaux enfants
ajoutés au modèle. Sans politique explicite, aucun descendant n'est exploité :
les anciennes configurations ne sont pas élargies silencieusement. L'UI présente
les chemins et avertit des restrictions héritées. Une politique enfant s'applique
à toutes les lignes de la collection ; aucun contrôle ligne par ligne n'est ajouté.
Les informations de contexte restent potentiellement reformulables par l'IA.

Le filtrage s'effectue pendant la projection du contexte, puis la projection
publique récursive ne conserve que les champs effectivement restituables.
Le lot 02.B reste inchangé : la sélection finale référence la fiche racine, non
les lignes de sous-fiches. Les valeurs viennent toujours de la fiche autorisée.

### Limites et sécurité

- Racine à profondeur 0, au plus 3 niveaux de sous-fiches (alignement ADR 0083).
- Au plus 40 champs parcourus par objet dans une projection imbriquée, 20 lignes
  par collection, 200 nœuds (racine, champs et objets), 64 000 caractères cumulés
  de métadonnées et valeurs JSON par source (hors séparateurs de structure).
  Les limites historiques de 50 sources, 50 chaînes par liste et 8 000 caractères
  par valeur textuelle restituée restent applicables. Les projections imbriquées
  sont bornées dans l'ordre du schéma et des lignes ; les lignes vides sont omises.
  Ces limites sont des choix du lot, pas des limites de stockage de la fiche.
- Les modèles plats ou non migrés gardent la projection de contexte v1, y compris
  les textes longs ; les valeurs publiques plates gardent les limites v1. Le
  contexte d'un modèle qui active des descendants est soumis au budget v2.
- Les descendants ne deviennent pas indexables : l'index reste fondé sur les
  champs racine actuellement indexables. Aucun second appel de recherche.
- Les ressources HTTP(S) externes sont projetées dans leur objet ; elles ne sont
  pas révocables par ONIR-CMS. Les images internes racine conservent le protocole
  de signature existant. Les ressources internes imbriquées sont volontairement
  omises du contexte et de la restitution jusqu'au lot 04 : le jeton actuel
  identifie un champ racine et ne doit jamais être réutilisé pour un descendant.
  Le DTO refuse également une référence interne imbriquée trouvée en persistance.
- Les messages historiques restent des instantanés. Il n'y a pas de purge
  rétroactive de leurs valeurs textuelles ou URL externes.

## Non-régressions et changements intentionnels

| Situation | Résultat attendu |
|---|---|
| Fiche plate / configuration historique | Même sélection et projection v1 |
| Image interne racine | Même signature et contrôle HTTP qu'au lot 01-bis |
| Parent autorisé, descendant non déclaré | Descendant absent du contexte et du DTO (intentionnel) |
| Parent contexte, enfant public | Enfant seulement dans le contexte (intentionnel) |
| Schéma enfant absent ou cycle | Branche ignorée, aucune récupération alternative |
| Collection avec lignes invalides | Lignes valides groupées dans leur ordre relatif |
| Dépassement du budget v2 | Sous-ensemble borné, aucune sérialisation brute |
| Fichier interne imbriqué | Absent, pas de jeton racine détourné (limitation volontaire) |
| Réouverture v1 ou v2 | Projection publique compatible, bloc interne masqué |
| Sélection finale vide | Aucune source structurée (ADR 0150 inchangé) |

## Validation et périmètre

Tests unitaires de projection, politiques hiérarchiques, limites, parseur,
DTO et compatibilité v1/v2 ; test runtime avec un modèle enfant non activé comme
source autonome, une seule récupération racine et exclusion des champs privés.
Pas de migration SQL, de nouvelle dépendance, de modification du protocole Host
ni des templates externes. Publication du SDK, résolveur interne imbriqué,
indexation de descendants et validation réelle des templates restent à traiter.

## Complément lot 04

Les limites historiques relatives aux ressources internes (images racine uniquement)
sont levées par [ADR 0152](./0152-resolution-generique-ressources-fiches.md).
Le nouveau protocole de référence v2 autorise un chemin exact et les formats
compatibles du nouveau stockage. Les politiques, limites de composition et
anciennes références v1 restent applicables. Les nouvelles ressources nécessitent
la migration additive 0118 ; le stockage des messages et le contrat public ne changent pas.
