# 0127. Robustesse des exceptions et budget IA réel

- **Statut** : Proposé
- **Date** : 2026-11-30
- **Référence** : ADR-0120, ADR-0121, ADR-0122.
- **Complète** : ADR-0120 et ADR-0122.
- **Remplace** : aucune.

## Contexte

- `ports.runObjective()` peut lever une exception avant de retourner un résultat ;
- le budget est mis à jour après l’appel ;
- `aiCallsUsed` reste à zéro ;
- décomposition, routage, vérification et explication ne sont pas comptés.

## Décision

### 1. Exceptions structurées

Toute exception de `runObjective` est convertie en résultat :

```text
technical_error
transient_error
inconsistent
budget_error
```

Aucune exception ne doit traverser `runMission` sans être tracée.

### 2. Budget mis à jour dans un finally

Le temps actif et les tentatives sont réputés consommés même si l’objectif lève une exception.

### 3. Comptabilité IA

Compter :

- décomposition ;
- routage conversationnel ;
- planification ;
- vérification ;
- explication ;
- retries de génération structurée.

Si les tokens ne sont pas disponibles, les stocker à `null`, jamais à une valeur inventée.

### 4. Budget par type

```text
attempts
aiCalls
tokens?
activeDuration
```

Le budget d’un objectif ne peut pas dépasser le budget restant de mission.

## Conséquences

- Une exception ne bloque plus silencieusement l’orchestrateur.
- Le budget reflète mieux la consommation réelle.
- Les tokens sont explicitement inconnus si le fournisseur ne les expose pas.

## Tests attendus

- exception `runObjective` → résultat structuré ;
- budget temps/tentatives mis à jour malgré l’exception ;
- appels IA de décomposition/routage comptés ;
- tokens inconnus conservés à `null`.

## Amendements — réservation et interruptions

### Budget réservé avant appel

Avant chaque appel IA :

```text
vérifier le budget restant
réserver une enveloppe
appeler
consommer
rendre le reliquat
```

Le budget consommé est persisté même si l’appel échoue ou est interrompu.

### Classification des interruptions

```text
annulation utilisateur
→ aucune relance automatique

timeout fournisseur
→ récupération bornée éventuelle

erreur réseau
→ récupération bornée éventuelle

budget épuisé
→ arrêt explicite

incohérence
→ arrêt immédiat
```

### Comptage IA

Compter séparément :

- décomposition ;
- routage conversationnel ;
- planification ;
- vérification ;
- explication ;
- retries de génération structurée.

Les tokens inconnus restent `null`.

