# 09.C — Nettoyage des contrats résiduels

Base : `3f98490cceb3ec32f8984d8f7ce98002f6c0ec2e` (09.A/B). Starter 1.8.1 inchangé.

## Contrats publics

- OpenAPI v1 ne documente plus les cinq chemins médias/connaissances absents du routeur Next.
  Les schémas CRUD spécialisés et leurs paramètres sont retirés. Un test vérifie que chaque
  chemin documenté correspond à un fichier route.ts. Les autres chemins restent inchangés.
- Les scopes historiques sont encore reconnus par le parseur des clés API, sans création
  d'une nouvelle permission ni conversion implicite vers les permissions des fiches.
- Le DTO historique `sourceEnrichment` ne publie que `completed` ou `empty` : un pending
  persisté est lu comme empty. Les blocs persistés ne sont pas modifiés.

## Photos historiques

L'ancien `signedMediaUrl` fabriquait une URL vers une route supprimée. Les photos projetées
pour un ancien template sont désormais signées exclusivement par `signedSourceResourceUrl`.
La politique explicite ou la liste historique `publicFields` doit autoriser `fichier` ;
la capacité porte l'organisation, le chatbot, la fiche réelle, le modèle, le champ et
l'empreinte du fichier. Le handler générique conserve sa revalidation existante.
Une photo non restituable, hors organisation ou invalide n'est plus présentée comme un lien
cassé. Ce changement ne restaure pas les anciennes URLs déjà persistées : aucune réécriture
historique, aucune ouverture d'accès implicite. Les autres champs de transport historiques,
les liens et les citations sont maintenus. La projection n'effectue aucune récupération.

## Limites et audit 09.D

Aucune migration SQL dans 09.C. `chat_search_sessions` n'a plus de consommateur trouvé dans
le code de l'archive (seule la migration 0080 la définit). Avant de décider de la supprimer,
contrôler les dépendances SQL et usages externes sur les bases de test/préprod, les exports et
les procédures de rollback ; décider d'une migration séparée sans CASCADE. Ne jamais modifier
les anciennes migrations. `search_tool` reste lu et écrit dans la configuration : ce n'est
pas le même cas que la table de sessions. Les noms d'opération IA historiques restent dans le
catalogue statistique. La garde défensive du chemin différé est conservée (test Search V2).
Les anciens templates, SDK publiés et configurations persistées doivent être inventoriés avant
la suppression définitive des formats `medias`, `connaissances`, `blocks` et `sourceEnrichment`.

## Qualification

Exécuter typecheck, Biome, Vitest, intégration PostgreSQL et build sur le commit final.
Vérifier une photo avec `publicFields: ["fichier"]` puis une politique explicite,
la révocation de portée, l'absence de restitution sans autorisation, et les liens historiques.
Vérifier le contrat OpenAPI, Starter 1.8.1 et un ancien template réellement utilisé.
Aucune intervention production ; cache, algorithmes de recherche et stockage inchangés.
