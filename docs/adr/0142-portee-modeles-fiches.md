# 0142. Portée des modèles de fiches

- **Statut** : Proposé
- **Date** : 2026-12-03
- **Référence** : ADR-0140.

## Contexte

Les connaissances et médias portent aujourd'hui `chatLinkIds` par
enregistrement. Les fiches le portent aussi par fiche, et les fiches collectées
sont rattachées au chatbot qui les a produites.

Une portée par modèle simplifie le modèle mental, mais peut élargir ou réduire
les droits existants si elle est appliquée sans transition.

## Décision

- `FicheModel.chatLinkIds` est la portée par défaut.
- `Fiche.chatLinkIds` est conservé comme override temporaire.
- Le runtime applique l'override de la fiche s'il est non vide, sinon la portée
  du modèle.
- Aucun élargissement silencieux n'est autorisé pendant la migration.
- Les fiches collectées conservent leur rattachement au chatbot source via
  l'override jusqu'à la fin de la migration.

## Conséquences

- Audit obligatoire des portées existantes avant backfill.
- Les APIs historiques continuent d'exposer `chatLinkIds`.
- La suppression de l'override fera l'objet d'une décision ultérieure.
