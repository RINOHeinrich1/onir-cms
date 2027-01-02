# ADR-0208 — Défauts de création manuelle par orientation : site anonyme et sources non imposées

- **Statut** : Proposé
- **Date** : 2027-01-02
- **Complète** : [ADR-0207](./0207-constructeur-progressif-unifie-enrichissement-onir-cms.md)
- **Portée** : formulaire de création manuelle `/liens/nouveau`, validation des étapes et futurs adaptateurs du constructeur progressif

## Contexte

Le formulaire manuel de création a hérité de plusieurs valeurs et validations pensées
pour l’assistant IA :

- un nouveau projet démarrait avec une identification de page `contact` (nom et
  contact), même lorsque l’orientation choisie est `website` ;
- l’étape « Contenus et données » exigeait au moins une source d’information
  (`hasDraftInformationSource`), y compris pour un site sans liaison dynamique ;
- cette règle obligeait donc à rattacher un modèle de fiches ou une autre source à un
  site qui n’en a pas besoin, alors qu’un site vitrine peut être entièrement statique.

Ces comportements ne sont pas des exigences produit d’ONIR-CMS : ce sont des résidus
du parcours assistant. La création manuelle doit exprimer les vrais prérequis de
chaque orientation et rester la source de vérité que le constructeur progressif
réutilisera.

## Décision

### 1. Identification par défaut d’un site

Un nouveau projet créé avec l’orientation `website` démarre avec :

- le canal `page` activé ;
- `identificationMode = "anonymous"` ;
- aucun profil ni règle d’inscription/2FA appliqué tant que l’utilisateur ne choisit
  pas explicitement `registered`.

Le mode `contact` reste le défaut des parcours non-site (assistant et création libre),
et les brouillons existants conservent leur valeur enregistrée. Aucune migration
forcée n’est appliquée aux brouillons ou projets existants.

### 2. Aucune source d’information imposée par défaut à un site

Un site sans liaison dynamique n’exige ni modèle de fiches, ni source d’information,
ni vue métier. La validation de l’étape « Contenus et données » ne bloque pas un
projet `website` au motif qu’aucune source n’est active.

Une source (modèle de fiches, vue métier ou autre contrat de données) ne devient
obligatoire que si une configuration explicite la référence — par exemple un contrat
de data binding d’un template, une collecte ou une vue métier soumise à une source.
Cette exigence est alors portée par les validateurs du contrat concerné, pas par une
règle générique de l’orientation.

Pour les autres parcours, les règles existantes sont conservées et alignées entre
création et édition :

- assistant en opération `inform` ou `hybrid` : au moins une source d’information ;
- opération `collect` ou `website` : aucune source d’information exigée par défaut ;
- `business-monitoring` : les exigences de données découlent des modèles et vues
  sélectionnés, sans obligation générique de source à l’étape de contenu.

La règle est centralisée dans une fonction de domaine/testable
(`requiresInformationSource`) et partagée par les validateurs de création et
d’édition ; aucune interprétation heuristique n’est introduite.

## Conséquences

- Un site public ne demande plus par défaut les coordonnées d’un visiteur sans raison ;
- un site vitrine peut être créé sans modèle de fiches et pourra recevoir ses
  liaisons dynamiques ensuite, sous réserve des contrats du template ;
- les brouillons existants et leurs choix explicites restent compatibles ;
- les tests de création manuelle et le futur constructeur progressif disposent d’une
  règle unique et explicite, documentée ici et alignée sur ADR-0207.
