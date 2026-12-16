# ADR 0183 — Search V2 : échantillons systématiques et options de champs exhaustives

- **Statut :** Accepté — implémenté
- **Date :** 2026-12-16
- **Références :** ADR-0169 (Search V2), ADR-0182 (Search V2.1).
- **Modifie :** ADR-0169 sur l’opt-in des échantillons.

## Contexte

Search V2 ne transmettait aucun échantillon de valeurs à l’IA sans une approbation serveur `SearchSampleApproval` qui n’était ni persistée, ni exposée par une API ou une interface. Les champs `select` et `multi` n’exposaient pas non plus leurs options au planificateur. L’IA devait donc deviner les valeurs métier à partir des seuls libellés, ce qui dégradait la qualité des plans (tags, catégories, valeurs réelles).

## Décision

1. **Suppression de `SearchSampleApproval`** : aucun opt-in séparé n’est requis. Si un champ est marqué comme indexé et n’est pas exclu par `fieldUsage`, il peut être échantillonné.
2. **Échantillons systématiques** : jusqu’à 4 champs indexés, 3 valeurs courtes par champ, 12 valeurs par tour, valeurs texte et nombres. Les valeurs ne sont plus filtrées par une heuristique de sensibilité ; la responsabilité de ne pas indexer une donnée sensible appartient à la configuration du modèle (`indexFields` / `fieldUsage`).
3. **Options exhaustives** : pour les champs `select` et `multi`, toutes les options définies dans le modèle sont transmises dans le catalogue et le prompt du planificateur.
4. Les limites de taille du prompt, de lecture et de transaction restent inchangées.

## Conséquences

- L’IA comprend mieux le contenu réel des colonnes et les valeurs possibles des listes.
- Ne jamais marquer un champ sensible comme indexé.
- Les tests d’opt-in sont remplacés par des tests d’échantillonnage direct et de transmission des options.
