# ADR 0148 — Contrat de sources conversationnelles génériques

Statut : Proposé (patch de challenge).

## Contexte

ADR 0146 unifie la récupération mais le runtime produit des projections selon les
clés historiques. Une image issue d'une fiche métier ne suit pas le même chemin
qu'une photo système ; le texte peut ignorer une ressource jointe.

## Décision proposée

- Récupérer les fiches autorisées via le port existant ; projeter leurs champs déclarés indépendamment de la clé du modèle.
- Séparer le contexte IA de la projection publique. `publicFields` est une liste explicite de champs restituables par modèle et chatbot.
- Le message public contient `content` et `sources?` ; le template rend les types et valeurs, pas les catégories de modèles.
- Persister un bloc interne `conversation_sources` version 1 dans le stockage existant des blocs. À la frontière API/Host, l'extraire en `sources` sans transmettre le bloc de stockage.
- Conserver `medias`, `knowledge`, `blocks` historiques via un adaptateur sans seconde récupération. Aucune nouvelle branche métier dans le cœur générique.
- Les références des images internes sont persistées sans URL temporaire ni clé brute. Le DTO génère une URL signée ; le serveur revalide configuration, portée et ressource lors de la lecture.

## Conséquences et limites du lot

Les anciens templates n'exploitent pas automatiquement les sources génériques.
La restitution différée, les références imbriquées, les fichiers internes non-images,
la publication SDK et la migration complète des templates constituent des lots distincts.
La compatibilité historique conserve ses propres limites. Les données textuelles
publiées dans un message constituent un instantané, non une révocation rétroactive.
Le filtrage des champs restituables ne constitue pas une politique de confidentialité
du texte généré par l’IA.
Les URL externes ne sont pas révocables par le backend ONIR-CMS.

**Évolution :** voir ADR 0149 pour les politiques d’exploitation des champs, la
compatibilité de `publicFields` et le traitement de la galerie historique.

**Évolution 02.B :** voir ADR 0150 pour la distinction entre candidats récupérés,
sources déclarées utilisées et sources effectivement présentées. Seules les dernières
sont persistées dans le bloc générique ; les projections historiques suivent cette
décision selon leur rôle.

## Complément lot 03

L'ADR [0151](./0151-sources-conversationnelles-imbriquees.md) étend le contrat aux
valeurs composées `fiche` et `tableau_de_fiches`. Les blocs v1 restent lisibles ;
les blocs contenant des sous-fiches sont écrits en v2. Le contrat Host reste
`message.sources` et les références internes imbriquées restent hors périmètre.

## Complément lot 04

Les limites historiques relatives aux ressources internes (images racine uniquement)
sont levées par [ADR 0152](./0152-resolution-generique-ressources-fiches.md).
Le nouveau protocole de référence v2 autorise un chemin exact et les formats
compatibles du nouveau stockage. Les politiques, limites de composition et
anciennes références v1 restent applicables. Les nouvelles ressources nécessitent
la migration additive 0118 ; le stockage des messages et le contrat public ne changent pas.
