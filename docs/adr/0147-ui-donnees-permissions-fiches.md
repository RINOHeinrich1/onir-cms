# 0147. UI Données — permissions par défaut, sélection accessible et actions groupées

- **Statut** : Proposé
- **Date** : 2026-12-04
- **Référence** : ADR-0140, ADR-0142, ADR-0146

## Contexte

La page `/donnees` centralise les modèles de fiches et leurs fiches. Trois
besoins restent ouverts :

1. Dans l’édition d’un chatbot, la sélection de fiches propose des fiches que
   le chatbot ne peut pas réellement utiliser à cause de leur portée.
2. L’administration de nombreuses fiches impose des modifications répétitives
   de portée et de catégories.
3. La portée des nouvelles fiches n’est pas définie au niveau du modèle : elle
   dépend du formulaire ou vaut implicitement `global`.

La portée `restricted` doit rester une autorisation serveur, pas une simple
indication visuelle. Une fiche inaccessible ne doit jamais pouvoir être
sélectionnée par contournement de l’UI.

## Décision

### 1. Permission par défaut portée par le modèle

Chaque modèle `fiche_collectes` porte :

```text
default_scope_mode   : global | restricted | none
default_chat_link_ids: uuid[]
```

Valeurs par défaut :

```text
default_scope_mode   = global
default_chat_link_ids = []
```

La création d’une fiche utilise ces valeurs si le formulaire ne fournit pas de
portée explicite. Les fiches existantes ne sont pas modifiées.

`default_scope_mode = restricted` exige au moins un chatbot autorisé.

Les modèles système restent verrouillés pour leur structure, mais leur
permission par défaut est modifiable via une action dédiée.

### 2. Sélection de fiches dans un chatbot

L’API de sélection expose, pour chaque fiche, son éligibilité au chatbot
courant :

- `global` : sélectionnable ;
- `restricted` avec le chatbot courant dans `fiche_chat_links` :
  sélectionnable ;
- `restricted` sans le chatbot courant : grisée, badge « Restreinte » ;
- `none` : grisée, badge « Sans accès » ;
- `inherit` : éligibilité calculée depuis la portée du modèle.

L’éligibilité est calculée côté serveur. L’écriture d’une sélection contenant
une fiche non éligible est refusée.

Une icône de configuration ouvre la fiche concernée :

```text
/donnees/{modelKey}/{ficheId}
```

Elle ne redirige pas vers la configuration du modèle.

### 3. Actions groupées

La liste des fiches d’un modèle supporte :

- sélection individuelle ;
- sélection de tous les résultats filtrés ;
- changement de portée :
  - globale ;
  - restreinte avec choix de chatbots ;
  - sans accès ;
- ajout et retrait de catégories (sans remplacement destructif) ;
- barre de sélection courte avec **Modifier la sélection** ;
- page de modification groupée dédiée avec bouton retour ;
- confirmation explicite ;
- traitement transactionnel ;
- limite de 500 fiches par opération.

Les actions groupées ne portent que sur la sélection courante. Les filtres et
la pagination ne doivent pas élargir silencieusement la sélection.

## Conséquences

- Migration `0117` : colonnes de permission par défaut sur `fiche_collectes`.
- Le domaine et le repository des modèles exposent les permissions par défaut.
- La création de fiches résout la portée depuis la fiche ou le modèle.
- L’API de sélection chatbot enrichit les fiches avec `eligible`, `reason`.
- Une API d’action groupée est ajoutée, protégée par `project:write`.
- La page modèle ajoute une sélection multiple et une barre d’actions.
- Le formulaire de modèle ajoute la permission par défaut.
- Les tests couvrent les portées, l’inéligibilité, les actions groupées et la
  transaction.

## Alternatives écartées

- **Filtrer uniquement côté client** : contournable et insuffisant.
- **Utiliser `fiches.chat_link_ids` comme autorité** : source dénormalisée
  pouvant être obsolète après révocation. `fiche_chat_links` reste l’autorité
  pour les fiches restreintes.
- **Remplacer les catégories lors d’une action groupée** : risque de perte de
  métadonnées ; l’ajout/retrait est préféré.
- **Sélectionner toutes les fiches de l’organisation depuis un filtre** :
  dangereux et non prévisible ; la sélection suit les résultats affichés.

## Hors périmètre

- Modification de la logique de récupération runtime.
- Refonte des APIs publiques.
- Suppression des tables legacy.
- Nouvelle politique de portée des modèles.
