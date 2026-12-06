# ADR 0167 — Limites configurables des candidats de récupération

## Statut

**Proposé** — aucune implémentation dans cette ADR.

## Date

2026-12-06.

## Références

ADR 0141 (stratégies de récupération), ADR 0149 (politiques d'exploitation
des champs), ADR 0161 (données dynamiques des templates), ADR 0166 (RBAC
personnalisable).

## Contexte

Le moteur de récupération des fiches applique aujourd'hui une limite de
**40 candidats** :

- valeur par défaut dans `defaultModelRetrieval` ;
- plafond dans `parseRetrieval` ;
- plafond dur dans `selectFichesByIndex` ;
- plafond dur dans `searchFichesByIndex` ;
- plafond UI à 40 dans `FicheRetrievalEditor`.

Cette limite protège les coûts et la taille du prompt, mais elle est rigide et
ne correspond pas à tous les usages. Un catalogue de 1 000 candidats courts peut
rester peu coûteux avec certains fournisseurs, tandis qu'un catalogue de 40
candidats très riches peut déjà être volumineux.

Le coût dépend de plusieurs facteurs :

- nombre de candidats ;
- nombre de champs d'index ;
- longueur des valeurs ;
- modèle et fenêtre de contexte ;
- nombre d'appels par conversation.

La limite de 40 ne doit donc plus être une limite métier imposée à tous.
Elle doit devenir un **seuil d'avertissement** et une **valeur par défaut**, pas
un plafond universel.

## Décision

### 1. Supprimer la limite métier universelle de 40

`maxCandidates` devient configurable au niveau du modèle de fiches.

La valeur 40 devient :

- la valeur par défaut ;
- le seuil d'avertissement et de confirmation.

Elle ne doit plus être un plafond imposé à toutes les organisations.

### 2. Avertissement au-delà de 40 candidats

Toute configuration de `maxCandidates > 40` doit déclencher :

```text
avertissement orange visible
+ estimation des tokens
+ estimation du coût
+ vérification du contexte du modèle
+ confirmation explicite
```

L'utilisateur peut confirmer et enregistrer.

L'avertissement n'est pas un blocage.

### 3. Super-admin sans plafond métier

Le super-admin n'est pas soumis à un plafond de candidats imposé par la
plateforme.

Il peut configurer une valeur supérieure à 40 après avertissement et
confirmation.

Il reste soumis :

- à la fenêtre de contexte du modèle ;
- aux limites techniques d'exécution ;
- aux quotas et rate limits de la plateforme ;
- à l'audit des valeurs exceptionnelles.

Une valeur impossible pour le modèle choisi doit être refusée avec un message
explicite, et non réduite silencieusement.

### 4. Profils de limites des organisations

Le super-admin peut créer et gérer des profils de limites.

Un profil contient au minimum :

```text
maxCandidates
maxResults
maxPromptTokens
```

Exemples :

```text
Standard    40 candidats
Extended   300 candidats
Large     1000 candidats
Custom     valeurs définies par le super-admin
```

Un profil est un plafond pour l'organisation.

Règles :

- une organisation peut configurer une valeur inférieure ou égale à son profil ;
- une organisation ne peut pas dépasser son profil ;
- une organisation peut dépasser 40 si son profil l'autorise, avec avertissement
  et confirmation ;
- une organisation sans profil reçoit le profil par défaut de la plateforme.

### 5. Profil par défaut de la plateforme

Le super-admin peut définir un profil par défaut.

Ce profil est attribué aux nouvelles organisations ou aux organisations sans
profil explicite.

Ce n'est **pas** un plafond global. Ce n'est pas non plus une limite imposée au
super-admin.

Vocabulaire retenu :

```text
profil par défaut plateforme
```

et non :

```text
plafond plateforme par défaut
```

### 6. Calcul de la limite effective

```text
si acteur est super-admin :
  effectif = valeur demandée
sinon :
  effectif = min(valeur demandée, profil de l'organisation)
puis :
  vérifier la fenêtre de contexte et le budget technique du modèle
```

Si aucun profil n'est attribué à l'organisation :

```text
profil effectif = profil par défaut plateforme
```

### 7. Exception super-admin

Si le super-admin configure un modèle d'une organisation au-delà du profil de
cette organisation :

- la valeur est acceptée ;
- l'exception est affichée dans l'UI ;
- l'écart est audité ;
- la valeur effective est celle du super-admin, sous réserve des limites
  techniques du modèle.

Exemple :

```text
Profil organisation : 300
Valeur super-admin  : 1000
Valeur effective    : 1000
Motif               : configuration super-admin
```

Cette exception doit rester visible et traçable.

### 8. Limites techniques distinctes des limites métier

Les limites suivantes ne sont pas des profils d'organisation :

- fenêtre de contexte du fournisseur ;
- nombre maximal de tokens du prompt ;
- timeout ;
- rate limit ;
- quota d'usage IA ;
- budget de facturation.

Elles doivent être vérifiées séparément.

Une configuration dépassant le contexte du modèle doit être refusée à la
sauvegarde, avec :

```text
réduire les candidats
ou changer de modèle
```

### 9. Pas de réduction silencieuse

Une valeur enregistrée ne doit pas être silencieusement remplacée par 40.

En cas de dépassement d'un profil :

- refus explicite à l'enregistrement pour un admin d'organisation ;
- ou valeur effective plafonnée uniquement si l'utilisateur est informé ;
- l'écart est audité.

Pour les configurations historiques devenues supérieures à un profil abaissé :

- conserver la valeur stockée ;
- appliquer la limite effective au runtime ;
- afficher un avertissement ;
- tracer l'écart ;
- ne pas réécrire la valeur sans action utilisateur.

### 10. Séparation `maxCandidates` / `maxResults`

`maxCandidates` borne le vivier présenté à la sélection.

`maxResults` borne le nombre de fiches réellement conservées.

Les deux valeurs sont indépendantes et peuvent avoir des profils différents.

### 11. UI

L'écran de récupération affiche :

```text
Candidats max : 300
Limite effective : 300
Profil organisation : 1000
Profil par défaut plateforme : 40
```

Et, si la valeur dépasse 40 :

```text
⚠ 300 candidats dépassent le seuil recommandé de 40.

Estimation :
- tokens d'entrée : ...
- coût estimé : ...
- contexte du modèle : ...

[Annuler] [Confirmer]
```

L'UI ne doit jamais laisser croire qu'une valeur supérieure à 40 est refusée si
le profil l'autorise.

### 12. Audit

Toute modification doit tracer :

- acteur ;
- organisation ;
- modèle ;
- ancienne et nouvelle valeur ;
- profil appliqué ;
- dépassement de 40 ;
- confirmation donnée ;
- exception super-admin éventuelle.

## Modèle de données proposé

```text
limit_profiles
  id
  name
  max_candidates
  max_results
  max_prompt_tokens
  is_default
  created_by
  updated_by
```

```text
organizations
  limit_profile_id nullable
```

```text
fiche_collectes.retrieval
  maxCandidates
  maxResults
```

Le profil est global et géré par le super-admin.

## Hors périmètre

- implémentation de cette ADR ;
- création de l'UI ;
- migration SQL ;
- RBAC des profils ;
- facturation ;
- quotas IA détaillés ;
- recherche sémantique ;
- fuzzy search.

## Conséquences

### Positives

- limite adaptée au budget réel de chaque organisation ;
- le super-admin garde la main ;
- les organisations peuvent utiliser des valeurs supérieures à 40 si autorisées ;
- avertissement explicite au-delà de 40 ;
- coût et contexte visibles avant confirmation ;
- distinction claire entre limite métier et limite technique.

### Négatives et risques

- risque de prompts très volumineux ;
- qualité de sélection IA potentiellement dégradée sur de grands catalogues ;
- coût récurrent si les appels sont nombreux ;
- complexité UI accrue ;
- nécessité de vérifier les limites de contexte par fournisseur ;
- risque d'incohérence entre profil et configurations existantes.

## Décisions ouvertes

1. Le super-admin peut-il toujours dépasser un profil d'organisation, ou doit-il
   d'abord augmenter le profil ? La présente ADR recommande l'exception traçée.
2. Le seuil d'avertissement reste-t-il fixé à 40 ou devient-il configurable ?
   La présente ADR retient 40 comme seuil fixe initial.
3. Les profils sont-ils uniquement globaux, ou peuvent-ils être dupliqués par
   organisation ? La présente ADR retient des profils globaux gérés par le
   super-admin.

## Alternatives écartées

- **Conserver 40 en dur** : trop rigide, ne reflète pas les budgets réels.
- **Laisser chaque organisation créer librement ses profils** : risque de
  dépassement de coût et de contexte.
- **Supprimer toute limite** : risque de prompts impossibles et d'abus.
- **Réduire silencieusement à 40** : comportement opaque et contraire à la
  décision utilisateur.
