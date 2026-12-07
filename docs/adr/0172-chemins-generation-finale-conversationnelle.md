# ADR 0172 — Chemins de génération finale conversationnelle

## Statut

Accepté.

## Contexte

Le runtime conversationnel produit deux catégories de réponse finale qui ne
doivent pas être confondues.

### Réponse avec sélection de sources

Des candidats de sources sont disponibles. La génération doit produire à la fois
le texte et les références utilisées ou jointes.

Chemin :

```text
candidats de sources
→ completeWithFinalSourceSelection()
→ enveloppe JSON
→ texte + usedSourceIds + sourceIds
```

### Réponse finale en texte simple

Aucun candidat de source n'est à sélectionner. La génération produit directement
le texte final.

Chemin :

```text
aucun candidat de source
→ completePlainReply()
→ texte final
```

« Source » désigne ici un candidat de restitution, pas une source de données
PostgreSQL ou Search V2.

## Décision

- Les deux chemins partagent les mêmes instructions de chatbot, la même langue,
  le même ton et les mêmes données métier.
- Une réponse tronquée n'est jamais publiée.
- Chaque chemin effectue au maximum une reprise contrôlée.
- La reprise ne rejoue ni outil, ni recherche, ni webhook, ni effet métier.
- Les erreurs d'autorisation et les erreurs métier ne sont pas masquées.
- Après épuisement des reprises, un message court et propre est publié.
- Le budget de la seconde tentative peut être ciblé sans modifier le budget
  global des parcours.
- Search V2 reste une stratégie de recherche ; il ne crée pas un troisième
  chemin de réponse.

## Conséquences

- `final-source-selection.ts` traite les réponses avec sources ;
- `complete-plain-reply.ts` traite les réponses en texte simple ;
- les parcours mission, sans mission et outils réutilisent ces chemins ;
- la logique de troncature est testée séparément des stratégies de recherche.
