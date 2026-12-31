# ADR-0200 — Regroupement par défaut des versions de templates par nom

- **Statut** : Accepté
- **Date** : 2026-12-31
- **Complète** : ADR-0199 (pagination curseur)

## Contexte

Après la pagination, la liste affichait encore plusieurs versions d'un même template
(ex. `Chatbot Atelier — Spin Product` 2.4.0 et 2.6.0) et plusieurs imports historiques
portant le même nom (ex. les sept `Atelier Kaze — Portfolio`). L'utilisateur veut un
choix simple : **une seule entrée par template logique, dans sa version la plus
récente**, avec une option explicite pour voir toutes les versions.

## Décision

1. **Clé de regroupement d'affichage** : `(publisher.id, nom normalisé)` où le nom est
   normalisé par suppression des accents, espaces de bord et casse. Cette clé sert
   uniquement à la présentation et au comptage/pagination ; elle n'est jamais stockée
   comme identité technique dans un projet ou une ressource.
2. **Identité technique inchangée** : `(publisher.id, manifest.id)` + `version` reste
   l'identité canonique utilisée pour la sélection, l'installation et le provisioning.
   Pas de champ `familyId` ajouté tant que les noms restent stables par famille.
3. **Version retenue par défaut** : dans chaque groupe, la version SemVer la plus
   élevée **compatible** avec le cadrage courant ; si aucune n'est compatible, la
   version SemVer la plus élevée du groupe est affichée (marquée incompatible) pour ne
   pas faire disparaître le template. Les versions pré-releases sont comparées selon
   SemVer.
4. **Case à cocher** : `Afficher uniquement les dernières versions des templates de
   même nom`, **cochée par défaut**. Décochée, elle affiche toutes les versions.
5. **Tout ou rien, côté serveur** : le regroupement s'applique avant le classement et
   la pagination. Coché, aucune autre version d'un même groupe n'apparaît, y compris
   sur les pages suivantes ; `total` compte les groupes/templates, pas les versions.
   Pas de mélange « dernière version en page 1, autres versions en page 2 ».
6. **Curseur** : le curseur reste opaque, lié à la révision, à l'empreinte de la liste
   classée et au mode `latest`/`all` ; un curseur d'un mode est refusé dans l'autre
   (`409`). Le changement de case réinitialise la pagination.
7. **API** : `GET /api/project-creations/{id}/templates?versions=latest|all&cursor=...`
   (`latest` par défaut) ; l'état public initial expose la première page en mode
   `latest` et `templateOptionsPage.versions`.

## Conséquences

- La liste par défaut devient lisible : un template logique = une ligne avec sa
  dernière version compatible, indépendamment des imports suffixés partageant le nom
  et le publisher.
- Les sept entrées `Atelier Kaze — Portfolio` sont regroupées par nom/publisher et
  affichées une seule fois (version 1.1.3 retenue) tant que l'option par défaut est
  cochée ; « toutes les versions » permet de retrouver les autres clés.
- Un renommage de template entre deux versions le ferait apparaître comme un nouveau
  groupe : c'est accepté explicitement (pas de mécanisme de famille séparé).
- Aucun appel IA, aucune modification des règles de compatibilité, de droits ou de
  sécurité.
