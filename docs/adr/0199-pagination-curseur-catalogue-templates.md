# ADR-0199 — Pagination par curseur du catalogue de modèles visuels

- **Statut** : Accepté
- **Date** : 2026-12-31
- **Contexte** : création de projets par IA (`/projets/nouveau`), sélection du rendu à l'étape 3

## Contexte

`rankProjectTemplateRecommendations` produisait un classement déterministe plafonné à
12 entrées et le parcours n'exposait que ces 12 `templateOptions`. Un template installé
et compatible mais classé au-delà de la 12e place (ex. `nutri-editorial`, sans
métadonnées `recommendation`, score 0) devenait inaccessible sans modifier le cadrage.

La pression sur le catalogue augmente avec les versions et les imports : le plafond
implicite cachait des templates valides, sans possibilité de parcourir la suite.

## Décision

1. **Classement complet côté serveur, pagination par curseur** :
   - le classement reste calculé côté serveur, de façon déterministe, sur tout le
     catalogue autorisé pour l'organisation ;
   - l'API renvoie une page de 12 options maximum, avec `page` :
     `{ returned, total, pageSize, hasMore, nextCursor }` ;
   - `nextCursor` est **opaque** (base64url d'une enveloppe versionnée) et contient
     l'offset suivant, l'identifiant de la révision et l'empreinte SHA256 de la liste
     ordonnée du catalogue (`basis`). Il ne contient ni secret, ni métadonnée privée ;
   - un curseur est refusé (`409 Conflict`) si la révision ou le catalogue ordonné a
     changé entre deux pages, et (`400 ValidationError`) s'il est malformé ou hors
     bornes.
2. **Lecture seule** : la page suivante est servie par
   `GET /api/project-creations/{id}/templates?cursor=...`, qui réutilise
   l'autorisation/session du parcours, ne modifie ni flux ni révision, n'appelle
   aucun fournisseur IA et ne crée aucune ressource.
3. **Compatibilité** : `revision.templateOptions` reste la première page (12 max) et
   `revision.templateOptionsPage` porte les métadonnées de pagination. Les clients qui
   ignoraient la pagination conservent les 12 premiers résultats comme avant.
4. **UI** : les boutons Précédent/Suivant utilisent uniquement le curseur ; la page
   courante est signalée, sans exposer le curseur, les hash ou identifiants internes.
   La pagination est réinitialisée au changement de révision ou de confirmation.
5. **Identité des templates** : l'identité canonique reste
   `(publisher.id, manifest.id)`, la version étant `manifest.version` ; les versions
   d'un même template sont regroupées par `visual_templates.id` /
   `visual_template_versions.template_id`. Aucun regroupement heuristique par `name`
   ou par suffixe d'identifiant n'est introduit.

## Hors périmètre (suites décidées séparément)

- **Filtre « dernière version par défaut »** (avec option explicite « toutes les
  versions ») : non inclus dans ce lot ; nécessite une règle de sélection de la
  meilleure version compatible par identité logique.
- **Doublons historiques créés à l'import** avec `manifest.id` suffixé (ex. les
  entrées `atelier-kaze-portfolio-*`) : ils restent des templates distincts selon
  l'identité canonique actuelle. Leur fusion/rattachement nécessiterait une
  identité de famille explicite ou une reprise administrée, sans déduction par regex.
- ~~Pagination côté client~~ / ~~augmentation silencieuse de la limite 12~~ : rejetées
  (transfert de tout le catalogue, plafond toujours arbitraire).

## Conséquences

- Tous les templates autorisés sont atteignables sans nouvelle analyse IA ni
  modification du cadrage ; un template sans métadonnée de recommandation n'est plus
  masqué par le plafond.
- Un catalogue modifié entre deux pages est détecté et demande un rechargement,
  évitant les doublons/sauts silencieux du classement.
- Les tests couvrent le parcours complet des pages, les bornes, les curseurs
  invalides/obsolètes et la conservation de la limite par défaut de 12 pour les
  champs historiques.
