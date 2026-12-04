# Validation technique — challenge runtime unifié

Branche : `challenge/unified-data-runtime`  
Base : `19edc3d`  
Patch principal : `onir-cms-unified-runtime.patch`  
Patch test : correctif `tests/unified-data-sources.test.ts`

## Commandes exécutées

| Commande | Résultat |
|---|---|
| `npm run lint` | OK |
| `npm run typecheck` | OK |
| `npm test` | 233 fichiers, 1291 tests réussis |
| `npm run test:integration` | 30 fichiers, 137 tests réussis |
| `npm run build` | OK |

Tests PostgreSQL exécutés sur une base jetable `onir_cms_challenge_test`, avec les secrets de test du workflow CI (`LINK_TOKEN_KEY`, `WEBHOOK_SECRET_KEY`, `CONFIG_MASTER_KEY`). Aucune base applicative de préproduction n'a été utilisée comme base de test.

## Correction technique confirmée

La projection dédiée `RUNTIME_COLUMNS` qualifie les colonnes avec `fiches.` pour la requête avec jointure `fiches / fiche_collectes`. Le test PostgreSQL couvre :

- isolation de tenant ;
- modèle autorisé ;
- portées `global`, `inherit`, `restricted`, `none` ;
- fiche archivée ;
- sélection d’IDs de fiches ;
- révocation d’un droit malgré un tableau dénormalisé obsolète.

## Régressions et risques identifiés

1. **Portée `restricted` plus stricte**  
   La requête runtime fait désormais foi sur `fiche_chat_links`, et non sur l’union avec `fiches.chat_link_ids`. Une ancienne donnée qui ne posséderait qu’un tableau dénormalisé, sans relation correspondante, devient inaccessible. C’est volontaire pour éviter la réactivation d’un droit révoqué, mais cela doit être audité sur les données existantes avant production.

2. **Mode média `illustration` non reporté dans le moteur unifié**  
   Les médias unifiés sont récupérés avec la réponse, tandis que le traitement asynchrone historique est neutralisé lorsque `dataSources` existe. La sémantique d’illustration différée des nouveaux modèles n’est donc pas implémentée par ce patch.

3. **`dataSources` présent mais vide devient canonique**  
   Une configuration contenant `dataSources.models = {}` désactive les anciennes sources, même si les anciens drapeaux sont encore à `true`. C’est cohérent avec la nouvelle source de vérité, mais il faut éviter qu’une sauvegarde UI crée accidentellement cet état.

4. **Routage mission `collect` / `hybrid`**  
   Une intention de collecte ou de clarification peut encore contourner la récupération des sources unifiées. Le patch trace ce routage, mais ne rend pas les données transversales à tous les chemins conversationnels.

5. **Plafond de 40 candidats**  
   Le classement lexical préalable améliore les recherches par termes, mais le mode `index` reste borné à 40 candidats. Un grand modèle sans correspondance lexicale peut encore perdre une fiche pertinente.

6. **Projection des connaissances**  
   Le contexte ajoute désormais les champs supplémentaires, mais la structure de projection reste spécifique aux clés `connaissances`, `photos` et `liens`. Un modèle futur devra être traité par la branche générique JSON, pas par un contrat déclaratif de projection.

7. **Dégradation non déterministe côté réponse**  
   Le prompt reçoit une consigne explicite en cas de source dégradée, mais le texte final dépend du modèle IA. Le système ne garantit pas mécaniquement une formulation d’indisponibilité.

## Revue critique

Le patch traite correctement la cause technique principale : l’ambiguïté SQL. Il améliore aussi la lisibilité des pannes avec des ports obligatoires à la frontière, des traces corrélées et un état `degraded`.

Il ne faut cependant pas confondre :

- **validation technique** : le correctif SQL et le branchement sont vérifiés ;
- **validation architecturale** : le runtime reste partiellement couplé aux catégories historiques, la configuration conserve plusieurs sources de vérité et la politique média n’est pas unifiée.

Le patch est donc techniquement validable pour une branche de challenge, mais son périmètre architectural reste volontairement intermédiaire.

## État de livraison

Aucun merge et aucun déploiement préproduction n’ont été effectués dans le cadre de cette validation.
