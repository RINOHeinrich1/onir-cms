# ADR 0171 — Compatibilité du runtime avant alignement du cache distribué

## Statut

Accepté.

## Contexte

L'infrastructure de production existante comprend déjà :

- HAProxy ;
- plusieurs instances Next.js ;
- un cache mémoire L1 ;
- un Valkey local par nœud pour le cache L2 ;
- un Valkey central pour la coordination, les invalidations et le temps réel ;
- PostgreSQL central comme source de vérité ;
- SSE et polling pour la synchronisation conversationnelle.

L'architecture fonctionnelle a fortement évolué depuis la conception de ces
mécanismes :

- fiches unifiées ;
- modèles de fiches enrichis ;
- configurations de chatbots étendues ;
- politiques `fieldUsage` ;
- Search V2 ;
- projections de templates ;
- restitution différée ;
- missions et parcours de formulation.

Les caches et invalidations historiques ne couvrent plus nécessairement les
nouveaux objets, les nouveaux écrivains et les nouvelles dépendances.

Une optimisation prématurée du cache distribué risquerait de masquer un défaut
fonctionnel, de rendre un bug dépendant du cache ou d'introduire des
incohérences entre nœuds.

## Décision

Le chantier est organisé en trois portes successives.

### Gate 0 — Compatibilité fonctionnelle sur l'existant

Avant toute modification du cache ou de l'architecture distribuée :

1. figer le HEAD de stabilisation courant ;
2. exécuter la version actuelle avec les caches désactivés ou contournés ;
3. exécuter la même version avec L1/L2 activés ;
4. tester un nœud puis deux nœuds ;
5. vérifier :
   - Search V2 ;
   - missions et parcours sans mission ;
   - sources immédiates et différées ;
   - collecte de fiche ;
   - fallback ;
   - troncature ;
   - SSE ;
   - polling ;
   - révocation, OTP, consentement et reprise humaine ;
   - absence de duplication de messages.
6. distinguer un défaut métier d'un défaut de cache.

Aucun cache nouveau n'est introduit pendant cette porte.

### Gate 1 — Alignement du cache et de la synchronisation existants

Après validation fonctionnelle :

- corriger les paramètres de configuration manquants ou mal persistés,
  notamment `replyMaxTokens` à confirmer ;
- cartographier les caches réellement utilisés et les décorateurs contournés ;
- aligner les objets fiches, modèles, politiques et projections ;
- vérifier les dépendances d'invalidation ;
- vérifier la couverture de tous les écrivains ;
- corriger le polling des messages modifiés ;
- vérifier SSE, reconnexion et Valkey Pub/Sub ;
- tester l'invalidation sur deux nœuds réels.

Cette porte vise la continuité fonctionnelle et la cohérence distribuée, pas
l'optimisation des performances.

### Gate 2 — Optimisation et scalabilité

Seulement après Gate 0 et Gate 1 :

- instrumenter ;
- mesurer les lectures SQL, le pool, les hit/miss et les invalidations ;
- définir des TTL et des caches ciblés ;
- mesurer les gains ;
- décider d'une activation progressive.

Les lots SC.01 à SC.08 restent la référence de cette porte.

## Règles invariantes

- PostgreSQL reste la source de vérité.
- Valkey central n'est pas un cache de données distant.
- Le cache n'est jamais une décision d'autorisation.
- Les contrôles de révocation, OTP, consentement, reprise humaine, quota,
  scope et Search V2 restent frais ou transactionnels.
- Aucun cache de résultats Search V2 ni de réponses IA.
- Aucun cache de données privées sans contrat de révision explicite.
- Une panne de cache ne doit pas devenir une absence de résultat métier.
- Une panne de cache ne doit pas élargir les droits.
- Aucune production touchée.
- Aucun benchmark 09.E.

## Conséquences

### Positives

- les défauts fonctionnels sont identifiés avant d'être cachés ;
- le cache existant est aligné sur les objets métier actuels ;
- les tests multi-nœuds portent sur un runtime déjà fiable ;
- la feuille de route SC est utilisée au bon moment ;
- le risque de régression de production diminue.

### Négatives et risques

- la mise en production est retardée par les tests de compatibilité ;
- certains défauts de cache peuvent rester visibles plus longtemps ;
- le périmètre Gate 0 doit être strictement borné pour ne pas devenir une
  refonte fonctionnelle ;
- les mesures de performance restent différées.

## Alternatives écartées

- **Optimiser immédiatement le cache distribué** : risque de masquer des bugs
  fonctionnels et de complexifier le diagnostic.
- **Conserver uniquement l'infrastructure historique** : ne couvre plus les
  objets et dépendances introduits depuis l'unification.
- **Refondre le cache et le temps réel en parallèle** : périmètre trop large
  avant validation de la version actuelle.

## Relation avec les lots SC

- SC.01 peut être préparé en lecture seule pendant Gate 0.
- Aucune modification de cache SC.02+ avant validation de Gate 0 et Gate 1.
- Les mesures et optimisations SC.08 restent postérieures à la stabilité
  fonctionnelle et à l'alignement du cache existant.
