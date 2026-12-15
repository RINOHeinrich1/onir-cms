# ADR 0176 — Édition de template par IA guidée par l’inspecteur

- **Statut :** Accepté
- **Date :** 2026-12-15
- **Références :** ADR 0105 (édition V2), ADR 0144 (routes templates), ADR 0162 (modèles et dépendances), ADR 0175 (portabilité).

## Contexte

L’entrée expérimentale « Agent Beta » expose une édition assistée par agent sous forme de parcours séparé. Cette approche n’est plus retenue dans l’interface d’édition des liens : elle est moins stable et ne s’appuie pas assez directement sur l’inspecteur V2 du template.

Le code de l’agent beta et de ses routes reste conservé pour un usage futur éventuel, mais il ne doit plus être proposé ni accessible depuis l’interface d’édition des liens.

Les briques d’édition IA existantes dans le dépôt doivent être réutilisées comme point de départ : contexte d’assistant d’affichage, tiroir d’édition, propositions d’édition, routes `ai-edit`, résolution de cible et validation des paramètres.

## Décision

L’édition assistée par IA est intégrée directement au studio d’affichage du template, sans expérience de chat généraliste.

### Parcours utilisateur

1. L’utilisateur clique sur le petit avatar de l’assistant dans l’interface.
2. Un message guidé s’affiche : « Sélectionnez la partie à éditer par IA, je ne peux modifier que les parties éditables du template. »
3. L’utilisateur sélectionne une zone éditable via l’inspecteur V2 (`selectedRegion`).
4. L’utilisateur saisit sa demande de modification dans une interface d’échange contextuelle.
5. L’IA étudie la faisabilité de la demande et répond.
6. Elle propose un compromis décrivant uniquement ce qui est réellement faisable sur la zone sélectionnée.
7. L’utilisateur peut accepter, reformuler sa demande ou refuser.
8. Après acceptation, seules les modifications autorisées de la zone sélectionnée sont appliquées.
9. Un bouton visible permet de désactiver l’édition par IA à tout moment.

Il ne s’agit pas d’un chat libre : l’interface n’échange que dans le cadre d’une sélection éditable et d’une demande de modification de template.

### Périmètre de modification

- La zone sélectionnée dans l’inspecteur est la seule cible autorisée.
- L’IA ne peut modifier que les paramètres et opérations déclarés éditables par le manifeste `editor` du template.
- Une proposition contenant une opération hors zone, un paramètre non éditable, une référence invalide ou une structure non prévue est refusée côté serveur.
- L’application reste validée par les contrôles existants des paramètres, collections, références et structure du template.
- L’application produit un brouillon modifiable ; l’enregistrement définitif reste une action explicite de l’utilisateur.

### Décision sur Agent Beta

- Le lien vers `/liens/[id]/agent-beta` est supprimé de la page d’aperçu.
- La route Agent Beta et le code `agent-poc` sont conservés mais rendus injoignables depuis l’interface et protégés par un contrôle d’accès explicite/désactivation (`AGENT_BETA_ENABLED=1` requis, sinon 404).
- Aucun code Agent Beta n’est supprimé dans cette décision.
- Aucune restauration de branche ni de fichiers historiques n’est utilisée pour cette évolution : les briques existantes sont réutilisées dans l’état courant.

### Réutilisation des briques existantes

- `DisplayEditAssistantDrawer` pour l’échange contextuel et la proposition ;
- `DisplayAssistantProvider` et `LinkDisplaySettings` pour la sélection de région, l’inspection, l’application et l’enregistrement ;
- `PlanProposal` pour afficher le compromis et les opérations proposées ;
- `/api/links/[id]/ai-edit` et ses sessions pour l’étude de faisabilité, la proposition et l’application ;
- `template-edit-resolver`, `plan-template-edit` et `generate-template-edit-proposal` pour le ciblage et la validation ;
- les contrôles d’accès `links:update` et l’audit existants.

### Interface d’échange

- L’interface ne s’active qu’après sélection d’une zone éditable.
- Elle affiche clairement la zone sélectionnée et le bouton de désactivation de l’IA.
- Elle permet de reformuler la demande sans quitter la sélection.
- Les réponses doivent distinguer :
  - ce qui est faisable ;
  - le compromis proposé ;
  - l’action d’application.
- Aucune opération n’est appliquée automatiquement sans validation utilisateur.

## Conséquences

### Positives

- Expérience cohérente avec l’inspecteur V2 et les capacités réelles du template.
- Réduction du risque de modifications hors périmètre.
- Réutilisation des contrats d’édition déjà testés.
- Agent Beta retiré de l’interface sans perte de code.

### Négatives / contraintes

- Certains templates sans `editor.version: 2` ou sans régions éditables ne pourront pas utiliser cette édition IA.
- Une sélection de zone est obligatoire avant toute demande.
- Les propositions IA doivent être revalidées systématiquement côté serveur.

## Tests attendus

- Agent Beta absent de l’aperçu et route non accessible depuis l’interface.
- Avatar ouvre le message guidé ; aucune demande possible sans sélection.
- Sélection d’une zone éditable puis demande : proposition de compromis, reformulation, application limitée à la zone.
- Refus serveur d’une proposition hors zone ou sur un paramètre non éditable.
- Désactivation de l’édition IA visible et fonctionnelle.
- Non-régression de l’inspection V2 et de l’enregistrement des paramètres.
