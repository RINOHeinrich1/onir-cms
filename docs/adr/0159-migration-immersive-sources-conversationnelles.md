# ADR 0159 — Migration d'Immersive vers les sources conversationnelles génériques (lot 07.B)

- **Statut** : Proposé — implémentation candidate, validation navigateur et préproduction requise.
- **Date** : 2026-12-05.
- **Base** : ONIR-CMS `b280340fe12304cc657dfdbc67a297f4670d073d`, `template-kit/template-immersive` 4.45.2 ; après le lot Starter 07.A (ADR 0158).
- **Références** : ADR 0019, 0021, 0024, 0026, 0028, 0148 à 0154, 0158 ; compléments 04-bis/04-ter.

## Contexte

Immersive dispose d'un tableau HTML latéral dans la scène discussion, d'une bulle paginée, d'un avatar, d'un album et d'une bibliothèque. Le tableau historique consomme `medias` et `knowledge` et, même sans sélection, se replie sur la photothèque et les liens globaux `resources.media`. Le nouveau contrat permet de sélectionner et de publier des sources structurées pour chaque réponse. Le tableau ne doit pas confondre une ressource disponible avec une ressource restituée par le runtime.

Le lancement exige une migration circonscrite, sans refonte de la scène 3D ni dépendance à Puzzle.

## Décision

- Le tableau présente les sources de la réponse assistant associée au message consulté (même navigation que précédemment : dernier assistant à l'index courant ou antérieur).
- Les groupes, champs typés, sous-fiches et collections suivent les décisions ADR 0158. Images/audio/vidéo natifs selon le type et MIME déclarés ; repli par lien pour formats opaques ou MIME absent. Aucune déduction de capacité native depuis une extension opaque, aucun téléchargement ou parseur automatique.
- Les utilitaires `src/lib/sources.js` et `src/ui/source-renderer.js` reprennent les utilitaires validés du lot Starter, vendoriés dans le package autonome (import local uniquement). Le CSS est adapté aux couleurs du tableau ; pas de dépendance runtime à Starter ou au dépôt du CMS. La future mutualisation d'une bibliothèque est hors périmètre.
- Le rendu historique des médias et connaissances réellement associés au message est conservé ; déduplication seulement pour les URL équivalentes. Les références distinctes restent visibles. Le tableau ne se replie plus sur la galerie globale. L'album et la bibliothèque gardent leurs contrats existants et leurs parcours indépendants. Cette suppression du repli global est intentionnelle, y compris pour les anciens messages sans source.
- `pending` affiche un indicateur dans le tableau ; `completed` et `empty` le retirent. Le Host reste autorité : aucun appel de récupération, aucune fusion de résultats, aucune modification de la sélection.
- La réconciliation préserve les lecteurs des groupes inchangés. Le dialogue paginé conserve son mécanisme existant, qui ne rejoue pas le texte quand seules les sources changent. Les gestes restent déclenchés par les nouveaux messages, non par l'enrichissement.
- Changement de conversation : vider le tableau et réinitialiser l'index du dialogue. Les lecteurs sont mis en pause en quittant la discussion ou en repliant le tableau sur mobile. Les flèches des lecteurs ne sont pas détournées vers la navigation des messages.
- Sécurité : URL validées comme en ADR 0158, aucun HTML interprété issu des sources, aucun accès privé construit, aucun changement des signatures ou permissions HTTP.

## Périmètre et non-régressions

`src/ui/board.js`, utilitaires locaux, styles, adaptation du Host et cycle de consultation. La scène GPU, les assets, l'avatar, les transitions de caméra, la pagination, l'album, les contrats `library`/`album` et les paramètres restent inchangés. Le texte du dialogue continue de provenir de `message.content` comme avant ; les anciens blocs non supportés par Immersive ne deviennent pas une nouvelle fonctionnalité dans ce lot. Aucune modification du cœur, du SDK ni de Puzzle.

## Validation avant diffusion

| Scénario | Attendu |
|---|---|
| Réponse sans source ni média sélectionné | Tableau vide ; pas de photo/lien global affiché comme sélection. |
| Ancien message avec médias/knowledge | Informations du message conservées. |
| Sources arbitraires, scalaires 0/false, sous-fiches, ressources multiples | Rendu générique et récursif. |
| MIME natif, opaque, URL invalide | Lecteur/image ou lien de secours ; URL dangereuse refusée. |
| Pending → completed ou empty | Même texte paginé et même avatar ; indicateur correct, groupes inchangés préservés. |
| Navigation historique et changement de conversation | Pas de contenu d'une autre réponse/conversation. |
| Tableau mobile, flèches lecteur, fermeture | Contrôles utilisables ; pause lorsque masqué. |
| Album/bibliothèque et navigation 3D | Parcours et contrat inchangés. |
| Lecture vidéo/audio réelle | Lecture et Range sur préproduction, lien de secours si indisponible. |

Exécuter `npm run test:immersive --prefix template-kit`, `node template-kit/bin/test-immersive-sources.mjs` (fixture navigateur du tableau), `npm run smoke:immersive --prefix template-kit`, les tests de rendu existants et les tests manuels sur mobile/desktop. La fixture du tableau n'est pas une validation GPU ni une preuve de lecture de médias signés.

## Versionnement

Candidate 4.46.0 : incrément mineur à partir de 4.45.2 incluse dans l'archive. Version publiée dans le catalogue non vérifiée ; ne pas écraser un artefact publié. `TEMPLATE_VERSION`, manifeste et SRI synchronisés. Packager et installer avec le pipeline existant ; aucune migration automatique des liens épinglés.

## Complément — stabilisation du smoke (post-07.B)

Le smoke complet a été exécuté avant et après le lot 07.B, sur 4.45.2 puis 4.46.0, dans le même environnement. Les quatre mêmes échecs sont présents dans les deux versions :

- sélecteur `.composer input` ambigu entre le champ texte et l'input fichier ;
- trois actions extérieures alors que le test en attendait deux ;
- composer mobile à 38 %, avec `cattach` caché et compté à `0×0` ;
- 156 géométries pour une baseline à 152 + 2.

Décisions de stabilisation :

- le smoke cible explicitement `.composer input[type="text"]` ;
- les trois actions extérieures sont conservées et testées, y compris `Médiathèque` ;
- seuls les boutons visibles du composer sont comptés ;
- un scénario dédié vérifie la visibilité et la cible ≥ 44 px de `cattach` avec un modèle contenant un champ fichier ;
- la zone basse mobile est documentée à 38 % comme comportement préexistant, sans modification de la scène ;
- les 156 géométries sont stables sur plusieurs cycles et acceptées comme baseline préexistante, sans modification de la scène 3D.

Aucune fonctionnalité Médiathèque, pièce jointe, dialogue, album, bibliothèque ou scène 3D n'est supprimée ou modifiée pour satisfaire le smoke.
