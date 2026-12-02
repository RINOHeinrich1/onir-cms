# 0136. Résumé structuré du contexte conversationnel

- **Statut** : Proposé
- **Date** : 2026-12-02
- **Référence** : ADR-0123, ADR-0131, ADR-0133, ADR-0134, ADR-0135.

## Contexte

L’agent envoie au modèle plusieurs contextes différents :

- historique conversationnel ;
- analyse du template ;
- mission ;
- objectif ;
- tentative ;
- vérification ;
- preuves DOM.

Ces contextes n’ont pas le même cycle de vie ni la même structure.

Une compression globale serait dangereuse : elle mélangerait des faits
conversationnels, des états de mission et des preuves de rendu.

## Décision

Le résumé est organisé par niveau :

```text
conversation
mission
objectif
tentative
vérification
```

Le premier niveau implémenté est le **résumé conversationnel**.

## ConversationSummary

```ts
type ConversationSummary = {
  version: 1;
  thresholdTokens: number;
  summarizedUntil: string | null;
  userRequests: Array<{
    order: number;
    text: string;
    status: "done" | "failed" | "partial" | "pending";
  }>;
  completed: string[];
  notCompleted: string[];
  errorsToAvoid: Array<{
    error: string;
    why: string;
    howToAvoid: string;
  }>;
  decisions: string[];
  constraints: string[];
  importantRefs: string[];
  lastRequest: string | null;
  text: string;
  updatedAt: string;
};
```

## Seuil

Le seuil est configurable par modèle :

```text
threshold = min(200000, fenêtre_modèle - marge_sécurité)
```

Une estimation conservatrice peut être utilisée au départ :

```text
tokens ≈ caractères / 4
```

Le seuil de `200000` est un paramètre initial, pas une vérité universelle.

## Déclenchement

```text
si estimation tokens >= threshold
et messages anciens suffisants
→ résumer les messages anciens
→ conserver les N derniers messages bruts
→ fusionner avec le résumé précédent
→ remplacer les anciens messages dans le prompt
```

## Données conservées

Le résumé doit préserver :

- les demandes utilisateur dans l’ordre ;
- ce qui est fait ;
- ce qui n’est pas fait ;
- les erreurs à ne pas reproduire ;
- les décisions ;
- les contraintes ;
- les références importantes ;
- la dernière demande.

## Données non remplacées

Le résumé ne remplace jamais :

- `missionProgress` ;
- les objectifs ;
- les états de mission ;
- les révisions ;
- les checkpoints ;
- les preuves DOM ;
- les hashes ;
- les IDs exacts ;
- l’état accepté du template.

## Messages bruts

Les messages bruts restent en base et dans l’UI.

Ils ne sont plus injectés intégralement dans le prompt.

## Fusion

Un nouveau résumé ne remplace pas brutalement l’ancien.

```text
ancien résumé
+ messages anciens non résumés
→ nouveau résumé fusionné
```

Les décisions et erreurs déjà connues sont conservées.

## Désambiguïsation et erreurs

Le résumé doit contenir :

```text
erreur
pourquoi
comment l’éviter
```

Cela évite de répéter une stratégie déjà échouée.

## Niveaux séparés

### Mission

Le résumé de mission ne doit pas contenir l’historique conversationnel complet.  
Il contient :

```text
objectif
état
décisions
checkpoints
handoffs
problèmes
```

### Objectif

Il contient :

```text
objectif
critères
scope
tentatives
preuves
erreurs
```

### Tentative

Il contient :

```text
plan
opérations
observation
erreurs
```

### Vérification

Il contient :

```text
valeurs avant / après
diff
cible
preuves DOM
styles calculés
```

## Sécurité

- ne pas résumer les secrets ;
- ne pas injecter tout le HTML ;
- ne pas remplacer les faits structurés ;
- ne pas résumer la dernière demande ;
- ne pas perdre les IDs/hash ;
- ne pas accepter un résumé IA sans validation de structure.

## Tests

- seuil non atteint → pas de résumé ;
- seuil atteint → résumé créé ;
- messages récents conservés ;
- demandes utilisateur ordonnées ;
- erreurs conservées ;
- décisions conservées ;
- IDs conservés ;
- fusion avec ancien résumé ;
- résumé trop long → recompression ;
- IA indisponible → messages bruts conservés ;
- aucun impact sur `missionProgress`.

## Conséquences

### Positives

- contexte conversationnel plus court ;
- continuité conservée ;
- erreurs non répétées ;
- moins de tokens sur les longues conversations ;
- séparation claire des niveaux.

### Points de vigilance

- dérive possible des résumés ;
- coût de l’appel de résumé ;
- seuil dépendant du modèle ;
- nécessité de conserver les faits structurés ;
- nécessité de versionner le résumé.
