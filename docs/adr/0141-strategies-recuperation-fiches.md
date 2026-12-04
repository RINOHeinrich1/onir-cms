# 0141. Stratégies de récupération des fiches

- **Statut** : Proposé
- **Date** : 2026-12-03
- **Référence** : ADR-0140, ADR-0020, ADR-0049.

## Contexte

La récupération est aujourd'hui différente selon la source :

- connaissances : sélection par titre, puis injection du contenu ;
- médias : filtrage par libellé/description ;
- fiches : recherche structurée avec filtres et sessions.

Cette différence doit devenir une propriété du modèle de fiches, pas une
propriété du type d'objet.

## Décision

### Stratégies

Un modèle expose une stratégie :

```ts
type RetrievalConfig = {
  mode: "index" | "search" | "hybrid";
  indexFields: string[];
  maxCandidates?: number;
  maxResults?: number;
  fallback?: "index" | "title";
};
```

### Index

Les valeurs des champs d'index sont présentées au LLM. Chaque candidat possède
un identifiant stable :

```text
[fiche-42] titre: Tarifs | categorie: Commercial
[fiche-43] titre: Horaires | categorie: Support
```

Le LLM répond exclusivement avec des identifiants :

```json
{ "ficheIds": ["fiche-43"] }
```

Le contenu complet n'est chargé qu'après sélection. Les titres ne servent
jamais d'autorité ni de clé de sélection.

### Recherche

La recherche structurée existante est réutilisée : champs, filtres, statuts,
sessions, projections et limites.

### Hybride

Ordre proposé :

1. recherche structurée ;
2. si aucun résultat exploitable, fallback par index/titre ;
3. si toujours aucun résultat, réponse sans contexte.

Le coût et le nombre d'appels doivent être bornés.

### Sélection par index

- `indexFields` : 1..N champs texte, select ou multi ;
- valeurs normalisées, insensibles à la casse et aux accents ;
- `maxCandidates` pour borner le prompt ;
- `maxResults` pour borner le contexte final ;
- aucune recherche floue dans la première version ;
- les doublons d'index sont autorisés ; les IDs départagent.

### Portée et exécution

La stratégie est portée par le modèle. Elle pourra être surchargée par le
chatbot dans une décision ultérieure.

Le runtime choisit la stratégie à partir du modèle, jamais à partir du type
historique de la source. Le complément 02.A de l’ADR 0149 précise la
résolution déclarative par défaut et la frontière de compatibilité des anciens
repositories.

## Conséquences

- Nouvelle abstraction de récupération dans le runtime.
- Les connaissances et médias existants deviennent des adaptateurs.
- Les fiches actuelles restent en stratégie `search`.
- Les prompts et budgets doivent distinguer candidats et résultats.
- Les tests doivent couvrir index, search, hybrid et fallback.
- Aucune migration de données n'est nécessaire pour cette ADR seule.

## Hors périmètre

- Recherche vectorielle.
- Recherche floue.
- Stratégie par chatbot dans la première version.
- Modification du contenu des templates.
