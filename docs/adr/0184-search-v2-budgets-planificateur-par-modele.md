# ADR 0184 — Search V2 : budgets du planificateur IA paramétrables par modèle de fiches

- **Statut :** Accepté — implémenté
- **Date :** 2026-12-16
- **Références :** ADR-0169 (Search V2), ADR-0182 (Search V2.1), ADR-0183 (échantillons/options).

## Contexte

Les budgets du planificateur Search V2 étaient globaux et fixes (`completionTokens: 1600`, `totalMs: 8000` puis `20000`). Avec un modèle de raisonnement, les 1 600 tokens de complétion peuvent être entièrement consommés par le raisonnement avant la production du JSON, d’où un `finishReason` anormal et `AI_FAILED` sans exécution SQL.

## Décision

Ajouter dans `fiches_collectes.retrieval` (mode `search_v2`) deux réglages par modèle :

```json
{
  "plannerMaxTokens": 4096,
  "plannerTimeoutMs": 20000
}
```

- `plannerMaxTokens` : 256 à 8 192, défaut **4 096** ;
- `plannerTimeoutMs` : 3 000 à 60 000 ms, défaut **20 000** ;
- valeurs normalisées/bornées côté serveur par `normalizeSearchV2PlannerMaxTokens` et `normalizeSearchV2PlannerTimeoutMs` ;
- transmises à `executeSearchV2` par `createSearchV2Turn` depuis le modèle autorisé ;
- éditables dans `/donnees/<modele>/parametres` avec la charte UI ;
- persistées dans le JSON `retrieval` du modèle, sans migration SQL.

## Conséquences

- Un modèle peut adapter son budget à son fournisseur et à son volume de raisonnement.
- Les valeurs par défaut plus élevées réduisent le risque de troncature du plan.
- Le timeout et le plafond de tokens restent bornés pour éviter les dérives de coût/latence.
- Le budget de lecture DB reste indépendant et inchangé.
