# Exemples de rendu — vue métier data-only

Deux rendus du même contrat `TemplateBusinessViewData`, sans accès direct à la base ni au runtime :

- `renderBusinessViewTable(data)` : Template A, tableau accessible.
- `renderBusinessViewGraph(data, labelKey, valueKey)` : Template B, graphique en barres avec valeurs, légende textuelle et tooltip natif.

Le cœur fournit uniquement `data` ; chaque template reste libre de son rendu.
