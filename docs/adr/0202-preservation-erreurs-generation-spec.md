# ADR-0202 — Préservation des erreurs de génération ProjectSpec

- **Statut** : Accepté
- **Date** : 2026-12-31
- **Contexte** : création IA, phase `generateProjectSpec` ; incident préproduction `84b73f29` sur le parcours `babe1abe…`

## Contexte

Le `catch` global de `generateProjectSpec` remplaçait systématiquement toute exception par
`failure_code = generation_failed`, sans journaliser la cause ni enregistrer
`attempt_logs` / `failure_analysis`. Une exception interne survenue avant validation
produisait donc une ligne `failed` sans aucun détail : l’UI n’affichait qu’un fallback
générique (« Le brouillon ProjectSpec contient des champs manquants ou invalides ») avec
une « tentative 1 » fictive, alors qu’aucun diagnostic réel n’était conservé. Le compteur
de `repair_round` pouvait par ailleurs être hérité d’une révision précédente.

## Décision

1. **Erreurs fonctionnelles typées** : les rejets de brouillon lèvent une
   `GenerationContractError` portant le `failure_code` précis, l’analyse et les journaux de
   tentative. Le `catch` ne devine plus le code et ne force plus `generation_failed`.
2. **Aucun écrasement d’un échec déjà persisté** : le `catch` inspecte d’abord la
   réservation ; si elle est `completed`, il renvoie le résultat ; si elle est `failed`, il
   conserve `failure_code`, `attempt_logs` et `failure_analysis` existants et rattache
   l’analyse à l’erreur renvoyée. Il n’écrit que si la réservation est encore `reserved`.
3. **Erreurs internes préservées** : toute exception non fonctionnelle est classée
   `generation_internal_error` avec une entrée `attempt_logs` (`stage: "internal_error"`,
   nom de l’erreur comme code, durée, tokens, extrait borné), une `failure_analysis`
   expurgée (`category: internal_error`, consignes de réessai) et un log serveur
   structuré expurgé (organisation, acteur, session, hash, round, nom/message tronqué,
   aucun prompt/secret). Le client reçoit le `repair` via SSE, jamais la cause brute.
4. **Round de réparation cohérent** : un `repairRound` sans réservation en échec
   correspondante sur le hash courant est ignoré (ramené à 0) ; l’UI réinitialise
   `repairFailure`/`lastRetry` au changement de révision. Un réessai manuel ne peut donc
   plus numéroter un nouveau hash avec le round d’une ancienne révision.
5. **Analyse affichée exploitable** : l’UI affiche aussi `remainingBlockers` (code et
   chemin d’erreur, y compris pour une erreur interne) ; les anciennes lignes sans logs
   restent lisibles via le fallback explicitement génériques.

## Conséquences

- Une erreur fonctionnelle conserve son code précis (`generation_draft:models.definition`,
  `view.source`, etc.) et ses tentatives.
- Une erreur interne est enfin traçable côté serveur et côté utilisateur
  (`generation_internal_error`), sans exposer de secret ni de sortie IA.
- Le flux SSE continue de répondre HTTP 200 : l’erreur est portée par l’événement
  `result`, avec `repair`.
- Aucune règle métier, de facturation, de sécurité ou de commit n’est modifiée.
