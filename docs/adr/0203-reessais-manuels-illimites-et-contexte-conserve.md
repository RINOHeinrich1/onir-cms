# ADR-0203 — Réessais manuels illimités et conservation du contexte d’échec

- **Statut** : Accepté
- **Date** : 2026-12-31
- **Complète** : ADR-0201 (autocorrection contextuelle), ADR-0202 (préservation des erreurs)

## Contexte

La boucle de réparation automatique était plafonnée à `maxAttempts` (3) et le
`repair_round` était borné à 16 en base/API. L’UI envoyait un round local (0 → 1) alors
que la ligne échouée pouvait déjà être à un round supérieur ; le serveur exigeait
`requested > stored` et refusait de rouvrir l’échec. Conclusion : le bouton
« Réessayer la préparation » réaffichait l’ancien échec sans jamais relancer l’IA.

## Décision

1. **Deux niveaux distincts** :
   - un **run manuel** = un clic de l’utilisateur sur « Préparer mon projet » /
     « Réessayer la préparation » ; il n’existe **aucun plafond** du nombre de runs
     manuels ;
   - à l’intérieur d’un run manuel, la **boucle automatique** de réparation reste
     plafonnée à `maxAttempts` (défaut 3, maximum 8 selon ADR-0204) et s’arrête à l’épuisement.
2. **Réessai manuel autoritaire côté serveur** : le client envoie
   `manualRetry: true` (sans dépendre d’un round local). Si la réservation est
   `failed`, le serveur la rouvre **toujours** et fixe lui-même
   `repair_round = storedRound + 1`. Aucune limite de round (suppression des
   contraintes `BETWEEN 0 AND 16` par la migration additive `0194`, validation
   `repair_round >= 0` sans plafond métier).
3. **Contexte conservé inter-runs** : chaque tentative automatique reçoit le brouillon
   précédent borné + erreurs (code/chemin) + diagnostic + `mustDo`/`mustNotDo` +
   chemins verrouillés. Chaque nouveau run manuel reçoit en plus la
   `failure_analysis` (et le journal de tentative) du run échoué précédent ; les
   consignes sont accumulées/dédupliquées dans le diagnostic de la tentative suivante,
   sans limiter le nombre de réessais (seule la taille du texte est bornée).
4. **Bouton toujours disponible** : « Réessayer la préparation » reste affiché après
   tout échec final, y compris erreur interne, sans tenure liée au round. Le double
   clic est empêché côté UI (loading) et la réouverture concurrente reste protégée par
   la réservation transactionnelle (un seul run actif).
5. **Idempotence conservée** : un même run/essai garde sa clé d’attempt ; seuls un
   clic manuel explicite ou les essais automatiques du run courant créent de nouvelles
   clés. Un rejeu technique de la même requête sans `manualRetry` ne consomme rien.

## Conséquences

- L’utilisateur peut réessayer indéfiniment ; chaque clic consomme un nouveau run
  avec l’historique d’erreur du run précédent en contexte.
- La migration `0194` est additive et ne supprime aucune donnée ; les anciens rounds
  > 0 restent lisibles et un réessai manuel repart de `storedRound + 1`.
- Aucune règle métier, sécurité, facturation ou pipeline de commit n’est modifiée.

## Complément — limites d’exécution IA

La boucle serveur des phases `project_creation.brief`, `project_creation.answer`
et `project_creation.spec` porte la limite du cycle. Elle marque explicitement
ses appels D1 avec `attemptScope = creation_run` et une clé de tentative.
Une réparation ciblée consomme un essai du même cycle. La portée est interne,
jamais fournie par le navigateur. Les plafonds cumulatifs de **nombre**
d'appels de session et de phase sont alors inapplicables. Les autres appels
D1 gardent leurs limites, y compris les appels directs hors boucle.

Les plafonds de tokens, les allocations, le contrôle de l'organisation,
l'idempotence et la réconciliation des usages s'appliquent toujours.
Le journal et les numéros de tentative D1 sont cumulatifs. Une nouvelle
relance manuelle après échec conserve la même session et les données
récupérables. Le serveur choisit le tour suivant. Un ancien champ
`repairRound` reçu seul ne déclenche aucune relance.

Aucune réinitialisation des compteurs ni migration SQL. Pour la composition,
le meilleur candidat structuré disponible est la référence de travail, y
compris après un échec plus récent. Les règles d'arrêt F7 restent applicables.
