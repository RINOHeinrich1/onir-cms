# 08.D2.B — Retrait des traitements historiques de restitution

Appliquer après 08.D2.A. Base initiale : 6fb53415ef182b20baef7b3ea88d4fec8fa4e1e7.

- Supprime POST /api/chat/media, son cas d'utilisation et son limiteur.
- Supprime les ports et requêtes SQL de claim/publication différée qui ne sont plus appelés après A.
- Retire mediaPending du résultat métier ; les deux APIs conservent temporairement `mediaPending: false` pour la compatibilité.
- Les projections historiques medias/connaissances sont encore calculées à partir de la sélection générique, sans recherche spécialisée. Leur retrait du contrat public, et la purge des derniers repositories, restent à traiter séparément après inventaire des consommateurs.
- Les anciens blocs, médias déjà enregistrés et opérations IA historiques restent lisibles. Aucune migration SQL, aucune suppression de données.
- Starter 1.8.1 et les autres templates restent inchangés ; ne jamais réinstaller une version antérieure à celle effectivement déployée.

Qualification : exécuter typecheck, Biome, tests unitaires, intégration PostgreSQL, build et recette des hôtes page/widget. Vérifier l'absence des appels aux deux endpoints retirés, le chargement des fichiers signés, les sources anciennes et nouvelles, Search V2 et la reprise de conversation sur deux nœuds. Recharger les clients anciens et drainer les instances avant bascule. Ne toucher ni à la production ni au cache.
