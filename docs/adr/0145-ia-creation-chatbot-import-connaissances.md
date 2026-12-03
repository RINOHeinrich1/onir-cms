# 0145. IA de création de chatbot et import de connaissances

- **Statut** : Proposé
- **Date** : 2026-12-03
- **Référence** : ADR-0140, ADR-0143.

## Contexte

La génération assistée produit des candidats `titre` / `contenu`.
L'extraction de connaissances et l'import alimentent aujourd'hui la table
historique des connaissances.

## Décision

- Les prompts IA continuent de produire `titre` / `contenu`.
- L'adaptateur d'écriture crée des fiches dans le modèle verrouillé
  `connaissances`.
- L'extraction de connaissances et l'import utilisent le même adaptateur.
- Le provisioning et les invitations copient les fiches équivalentes.
- Les compteurs et les messages utilisateur restent fondés sur les
  connaissances, mais lisent les fiches.
- Aucune génération de modèle personnalisé par l'IA dans cette phase.

## Conséquences

- Les prompts IA restent stables.
- Les doublons sont détectés sur le titre, comme aujourd'hui.
- Les identifiants legacy restent mappés.
