# Migration UI vers /api/fiches — actions atomiques

Objectif : supprimer les adaptateurs `/api/connaissances` et `/api/medias`
après migration de l’assistant et du wizard chatbot.

## Lot A — Client fiches commun

- [ ] A01 créer `src/lib/fiche-data-client.ts` ;
- [ ] A02 charger les modèles via `/api/fiches-collecte` ;
- [ ] A03 exposer `knowledgeModelId()`, `mediaModelId(type)` ;
- [ ] A04 lister les fiches d’un modèle via `/api/fiches?filtre=toutes` ;
- [ ] A05 extraire les champs `data.titre` / `data.contenu` / média ;
- [ ] A06 tests unitaires du mapping modèle/fiches.

## Lot B — Assistant

- [ ] B01 `KnowledgeImportDialog` : scopes via `/api/links` (déjà fait) ;
- [ ] B02 conflits via fiches (déjà fait) ;
- [ ] B03 création via `/api/fiches` (déjà fait) ;
- [ ] B04 mise à jour via `/api/fiches/:id` (déjà fait) ;
- [ ] B05 remplacer `/api/connaissances/ai/extract` par `/api/assistant/knowledge/extract` ;
- [ ] B06 créer la nouvelle route extraction ;
- [ ] B07 supprimer l’ancienne route `/api/connaissances/ai/extract` ;
- [ ] B08 tests d’extraction et d’import.

## Lot C — Wizard chatbot

- [ ] C01 `chatbot-data-draft.ts` : remplacer conflits connaissance par fiches ;
- [ ] C02 créer les connaissances via `/api/fiches` ;
- [ ] C03 mettre à jour les connaissances via `/api/fiches/:id` ;
- [ ] C04 créer les liens média via `/api/fiches` ;
- [ ] C05 uploader les photos via `/api/fiches/photo` ;
- [ ] C06 finaliser les photos temporaires via `/api/fiches/:id` ;
- [ ] C07 supprimer/archiver les photos via `/api/fiches/:id` ;
- [ ] C08 conserver les scopes `chatLinkIds` ;
- [ ] C09 conserver les retries réseau ;
- [ ] C10 tests de brouillon, conflits et photos.

## Lot D — Suppression des adaptateurs

- [ ] D01 vérifier qu’aucun composant n’appelle `/api/connaissances` ;
- [ ] D02 vérifier qu’aucun composant n’appelle `/api/medias` ;
- [ ] D03 supprimer les routes `/api/connaissances/*` ;
- [ ] D04 supprimer les routes `/api/medias/*` ;
- [ ] D05 supprimer `checkConnaissanceConflicts` devenu inutile ;
- [ ] D06 supprimer les tests API correspondants ;
- [ ] D07 typecheck/lint/test/build.

## Lot E — Validation wizard

- [ ] E01 création chatbot simple ;
- [ ] E02 création avec connaissances ;
- [ ] E03 création avec liens ;
- [ ] E04 création avec photos ;
- [ ] E05 conflit connaissance ;
- [ ] E06 édition et scopes ;
- [ ] E07 suppression/archivage ;
- [ ] E08 retry réseau ;
- [ ] E09 aucune duplication.

## Lot F — Production

Prérequis absolus :

- [ ] F01 backup production valide ;
- [ ] F02 test de restauration ;
- [ ] F03 backfill 0111 vérifié ;
- [ ] F04 parité connaissances/médias ;
- [ ] F05 purge 0127 ;
- [ ] F06 provisioning 0128 ;
- [ ] F07 smoke production.

## Ordre

```text
A → B → C → D → E → F
```

Aucune production avant F01/F02.
Aucune suppression de route avant D01/D02.
