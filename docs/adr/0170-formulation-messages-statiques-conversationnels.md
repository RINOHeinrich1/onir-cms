# ADR 0170 — Formulation des messages statiques conversationnels

## Statut

Accepté.

## Contexte

ONIR-CMS dispose déjà d'une couche de formulation qui applique les instructions
du chatbot : objectif, ton, langue, guardrails, instructions supplémentaires et
consignes de mission, quel que soit le mode d'édition utilisé.

Certains parcours produisent des informations statiques : source indisponible,
absence de résultat, donnée absente, repli après échec de génération. Ces
informations ne doivent pas devenir des réponses définitives lorsqu'une
formulation IA est déjà prévue dans le parcours.

## Décision

1. Les messages statiques issus d'un résultat métier sont traités comme des
   **faits à formuler** et injectés dans la génération existante.
2. Aucun appel IA supplémentaire n'est ajouté uniquement pour reformuler un
   message statique.
3. Les instructions personnalisées sont résolues par la couche existante, sans
   distinction entre mode simple, mode avancé ou configuration historique.
4. Les messages suivants restent déterministes :
   - erreurs d'autorisation, de sécurité, de quota ou d'OTP ;
   - messages légaux ou de confidentialité ;
   - repli sûr après épuisement des tentatives ;
   - contenus volontairement définis par l'administrateur, publiés verbatim.
5. Une formulation ne doit jamais transformer :
   - une absence de résultat en indisponibilité ;
   - une indisponibilité en absence de données ;
   - une donnée absente en résultat inventé.
6. La formulation ne rejoue jamais un outil, une recherche, un webhook ou un
   effet métier.
7. Les limites de tentatives existantes restent applicables.

## Conséquences

- la couche de formulation reste unique ;
- les messages statiques deviennent du contexte, pas des réponses finales ;
- les fallbacks administrateur restent maîtrisés ;
- aucun nouveau moteur parallèle n'est introduit ;
- les stratégies de recherche, le cache et la scalabilité ne changent pas.
