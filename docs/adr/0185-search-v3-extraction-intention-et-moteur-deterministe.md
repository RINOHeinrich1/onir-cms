# ADR 0185 — Search V3 : extraction d’intention IA et moteur de matching déterministe

- **Statut :** Accepté — implémenté
- **Date :** 2026-12-16
- **Références :** ADR-0169, ADR-0182, ADR-0183, ADR-0184.

## Décision

Search V3 remplace la sélection de stratégies par l’IA (Search V2) par deux couches séparées :

1. **IA = extraction d’intention uniquement** :
   - filtres avec la même sémantique que Search V2 ;
   - mots-clés / expressions et leur portée (champs autorisés) ;
   - synonymes textuels et expressions proches ;
   - pour un champ `select`, les valeurs doivent appartenir aux options existantes sinon réparation.
2. **Moteur = exécution déterministe** :
   - un mot-clé est une unité de recherche, y compris multi-mots (`porte document` n’est pas découpé en `porte` + `document`) ;
   - les mots-clés sont recherchés séparément et combinés en OR : un seul mot-clé suffit ;
   - les filtres restent en AND obligatoire ;
   - toutes les méthodes texte sont appliquées côté serveur : exact, whole-word, begin, contains, fuzzy borné (Levenshtein), regex serveur échappée et normalisée (espaces/tirets/pluriels simples) ;
   - aucun choix de stratégie, priorité ou méthode par l’IA ;
   - contexte, catalogue, options, échantillons, isolation, budget, hydratation et sources identiques à Search V2/V2.1/V2.2 ;
   - une seule réparation ciblée en cas d’intention invalide.

## Format d’intention

```json
{
  "version": 1,
  "filters": [{ "field": "f3", "op": "lt", "value": 150000 }],
  "keywords": [
    {
      "text": "porte document",
      "fields": ["f1", "f2"],
      "synonyms": ["porte-document", "classeur", "cartable"]
    }
  ]
}
```

## Conséquences

- Résultats reproductibles et explicables côté moteur.
- Moins de tokens de sortie IA et moins de variabilité.
- Les synonymes enrichissent le rappel ; les filtres durs restent typés.
- `search_v2` reste inchangé ; Search V3 est un mode séparé `search_v3`.
