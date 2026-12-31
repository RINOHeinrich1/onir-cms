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
     plafonnée à `maxAttempts` (défaut 3, maximum 3) et s’arrête à l’épuisement.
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

Les plafonds techniques `project_ai_execution_limits` par session/phases
(`maxAttempts` 12 / 4 par défaut) bloquaient aussi les réessais manuels
(`AiQuotaExceededError : Limite IA de phase atteinte (tentatives)`). Pour les trois
phases de création IA, lorsque l’appelant ne fournit pas de limites explicites, les
limites de tentatives d’exécution sont portées à 10 000 (borne technique du
resolveur) afin que le **seul** plafond de tentatives soit celui de la boucle
automatique (`maxAttempts` de la phase). Les quotas de **tokens** de l’organisation
restent inchangés et continuent de protéger la facturation. Une erreur de quota IA
est désormais classée `ai_quota_exceeded` (avec analyse et journal) au lieu d’être
perdue en `generation_internal_error`.
