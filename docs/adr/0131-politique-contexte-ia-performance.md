# 0131. Politique de contexte IA : performance avant économie de tokens

- **Statut** : Proposé
- **Date** : 2026-12-01
- **Référence** : ADR-0110, ADR-0122, ADR-0125, ADR-0128, ADR-0130.

## Contexte

Les appels IA du moteur agentique utilisent des contextes de tailles très
variables : objectif, historique, skills, schéma du template, capacités,
candidats, observation, tentatives précédentes, erreurs et preuves.

Une optimisation excessive du nombre de tokens peut produire :

- des objectifs vagues ou irréalisables ;
- des plans rejetés ;
- des no-op acceptés ;
- des faux checkpoints ;
- des explications d’échec inutiles ;
- des reformulations utilisateur répétées ;
- un coût total plus élevé par demande réellement résolue.

Le coût unitaire des modèles utilisés reste faible au regard du coût d’un échec
fonctionnel. La priorité est donc la fiabilité du résultat, pas la minimisation
brute du prompt.

## Décision

La politique retenue est :

```text
contexte complet et pertinent sur les phases critiques
optimisation uniquement sur les données redondantes ou non critiques
budget mesuré par demande résolue, pas par token économisé
```

## Principe directeur

Un appel plus riche qui réussit est préférable à plusieurs appels pauvres qui
échouent.

```text
1 appel correct à 0,02 $
> 3 appels pauvres à 0,005 $
> 1 échec + 2 reformulations utilisateur
```

Le moteur ne doit pas couper le contexte critique pour économiser quelques
centimes.

## Contextes critiques

### Analyse et décomposition

Le contexte d’analyse doit contenir :

- les skills du template ;
- le schéma complet des paramètres ;
- les collections ;
- les champs ;
- les actions autorisées ;
- les règles d’insertion ;
- les scopes ;
- les références ;
- les valeurs actuelles ;
- les contraintes de la demande ;
- l’historique pertinent ;
- la mémoire opérationnelle utile.

La décomposition doit savoir ce que le Template permet réellement.

### Planification

Le contexte de planification doit contenir :

- les skills sélectionnés dans leur contenu complet ;
- les candidats pertinents ;
- les identifiants et chemins exacts ;
- le schéma des paramètres ;
- les valeurs actuelles ;
- la capacité ciblée ;
- les erreurs précédentes ;
- la tentative précédente ;
- l’observation courante.

Il est interdit de remplacer un identifiant ou un chemin exact par un résumé
ambigu.

### Vérification

La vérification doit recevoir :

- l’objectif ;
- le type d’objectif ;
- les valeurs avant et après ;
- le hash d’état ;
- la cible réelle ;
- le paramètre ou la collection concernée ;
- le style effectif lorsqu’il est disponible ;
- les preuves attendues ;
- le rendu observable.

Une vérification pauvre en contexte produit des faux positifs ou des faux
négatifs.

### Réparation et explication d’échec

Le contexte doit inclure :

- la trace complète ;
- la tentative échouée ;
- le plan précédent ;
- les erreurs techniques ;
- l’observation ;
- les contraintes ;
- la mémoire de mission ;
- les faits utiles de l’historique.

Une explication générique est une fausse économie.

## Optimisations autorisées

### 1. Mise en cache du contexte template

Le contexte du template peut être chargé une fois et réutilisé :

```text
templateId + templateVersion
```

Le cache doit être invalidé lorsque le template, la version ou les paramètres
changent.

### 2. Déduplication du prompt

Éviter de répéter :

- le schéma ;
- les skills ;
- les capacités ;
- les règles d’insertion ;
- les valeurs déjà présentes dans un bloc structuré.

### 3. Résumés structurés

Les données peuvent être résumées si les faits critiques restent explicites :

- identifiants ;
- chemins ;
- types ;
- contraintes ;
- erreurs ;
- décisions ;
- révisions ;
- hashes.

Un résumé ne doit jamais supprimer un fait nécessaire à l’exécution.

### 4. Préfiltrage déterministe

Les candidats peuvent être filtrés par :

- nom ;
- chemin ;
- collection ;
- type ;
- champ ;
- portée.

Ce filtrage doit être déterministe et auditable. Il ne doit pas masquer le bon
candidat.

### 5. Compression des logs

Les logs répétitifs peuvent être tronqués.

Les erreurs techniques, les raisons de rejet et les preuves ne doivent pas être
supprimées.

### 6. Modèles légers pour les tâches non critiques

Un modèle plus léger peut être utilisé pour :

- le routage `answer / analyze / execute` ;
- la génération de titres ;
- le résumé d’anciens échanges ;
- le classement de candidats.

Il ne doit pas être utilisé par défaut pour :

- la décomposition ;
- la planification ;
- la vérification sémantique ;
- la réparation ;
- l’explication d’un échec technique.

## Optimisation du contexte d’analyse

Le contexte d’analyse est un cas particulier : il doit être **complet sur les
capacités**, mais **structuré et filtré sur le bruit**.

### Chargement

```text
templateId + templateVersion
→ schéma complet
→ editor complet
→ skills
→ capacités dérivées
→ valeurs actuelles
→ contraintes de la demande
→ historique pertinent
```

### Skills

Pour l’analyse :

- catalogue complet des skills ;
- descriptions et cas d’usage ;
- capacités et contraintes ;
- sélection des skills pertinents ;
- chargement complet des skills sélectionnés pour la planification.

Ne pas injecter les fichiers complets de tous les skills dans tous les prompts.

### Paramètres et capacités

Le contexte d’analyse doit exposer :

```text
paramètres disponibles
collections disponibles
champs disponibles
actions autorisées
règles d’insertion
scopes
références
```

Cette visibilité doit être disponible pour l’IA et pour l’utilisateur.

### Réutilisation

Le contexte d’analyse doit être chargé une seule fois par mission ou par version
de template, puis réutilisé par :

- la décomposition ;
- le routage des skills ;
- la planification ;
- la vérification ;
- la réparation.

Cela réduit les tokens redondants sans réduire le contexte utile.

### Traçabilité

Le contexte d’analyse doit être résumé dans les traces :

```text
templateId
templateVersion
contextHash
nombre de paramètres
nombre de collections
nombre d’actions
skills disponibles
skills sélectionnés
```

Les détails complets restent accessibles dans l’arbre de traitement.

## Économies interdites

Sont interdites comme optimisation par défaut :

- retirer les skills du contexte d’analyse ;
- retirer le schéma ou les capacités du contexte d’analyse ;
- limiter arbitrairement les skills à un nombre trop faible ;
- couper les candidats pertinents ;
- remplacer un identifiant ou un chemin exact par un résumé ;
- supprimer la vérification sémantique pour économiser un appel ;
- supprimer les retries après un échec non déterministe ;
- résumer agressivement les contraintes ou décisions d’une mission ;
- utiliser un modèle léger sur une phase critique sans validation renforcée.

## Budget

Le budget doit être suivi par :

- phase ;
- mission ;
- demande utilisateur ;
- résultat obtenu.

Indicateurs utiles :

```text
tokens par phase
tokens par mission
taux de réussite au premier essai
nombre de retries
nombre de reformulations utilisateur
coût par demande résolue
```

Le coût par demande résolue est l’indicateur principal.

## Conséquences

### Positives

- meilleure fidélité d’analyse ;
- moins d’objectifs irréalisables ;
- moins de no-op et de faux checkpoints ;
- moins de reformulations ;
- diagnostic plus rapide ;
- meilleure visibilité des capacités du template.

### Négatives

- consommation de tokens plus élevée sur les phases critiques ;
- prompts plus volumineux ;
- cache et invalidation à maintenir ;
- nécessité de mesurer la qualité, pas seulement le coût.

## Invariants

- Le contexte critique n’est jamais coupé pour économiser des tokens.
- Les skills et capacités du template sont disponibles à l’analyse.
- Les identifiants et chemins exacts sont conservés.
- La vérification sémantique n’est pas remplacée par une économie de contexte.
- Les faits de mission et les contraintes ne sont pas perdus lors d’un résumé.
- Les optimisations sont mesurées par leur effet sur le taux de réussite.
