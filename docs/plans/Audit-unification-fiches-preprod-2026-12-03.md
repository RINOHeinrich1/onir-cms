# Audit unification fiches — préprod

- **Date** : 2026-12-03
- **Mode** : lecture seule
- **Base** : préprod

## Volumétrie

| metric | value |
| --- | --- |
| organisations | 14 |
| connaissances | 131 |
| medias | 14 |
| fiches | 20 |
| chatbots | 20 |
| configurations | 58 |

## Portées existantes

| kind | organization_id | total | globales | scopees | max_liens_par_element |
| --- | --- | --- | --- | --- | --- |
| connaissances | 00000000-0000-0000-0000-000000000025 | 88 | 0 | 88 | 3 |
| connaissances | 33012616-7541-4048-be3a-0f29476e91ea | 20 | 0 | 20 | 1 |
| connaissances | 8c03dfed-a9be-4f24-bddb-6678c3021095 | 22 | 0 | 22 | 1 |
| connaissances | d1d44554-755e-412d-ba9a-4a7065dcccef | 1 | 1 | 0 | 0 |
| medias | 00000000-0000-0000-0000-000000000025 | 3 | 1 | 2 | 2 |
| medias | 33012616-7541-4048-be3a-0f29476e91ea | 5 | 0 | 5 | 1 |
| medias | 8c03dfed-a9be-4f24-bddb-6678c3021095 | 1 | 0 | 1 | 1 |
| medias | d1d44554-755e-412d-ba9a-4a7065dcccef | 5 | 0 | 5 | 1 |

## Références de portée orphelines

| kind | organization_id | references_orphelines |
| --- | --- | --- |
| connaissances | 00000000-0000-0000-0000-000000000025 | 82 |
| connaissances | 33012616-7541-4048-be3a-0f29476e91ea | 18 |
| medias | 33012616-7541-4048-be3a-0f29476e91ea | 3 |
| medias | 8c03dfed-a9be-4f24-bddb-6678c3021095 | 1 |
| medias | 00000000-0000-0000-0000-000000000025 | 1 |

## Doublons de titres / libellés

_Aucune donnée._

## Catégories

| kind | associations | categories |
| --- | --- | --- |
| media | 0 | 0 |
| connaissance | 0 | 0 |
| lien | 0 | 0 |

## Médias

| type | total | actifs | photos_sans_fichier | liens_sans_url | octets_stockes |
| --- | --- | --- | --- | --- | --- |
| lien | 2 | 2 | 0 | 0 | 0 |
| photo | 12 | 12 | 0 | 0 | 682116 |

## Configurations chatbot

| organization_id | configurations | avec_connaissances_selectionnees | avec_medias_selectionnes | avec_fiches |
| --- | --- | --- | --- | --- |
| 00000000-0000-0000-0000-000000000025 | 29 | 0 | 0 | 12 |
| 33012616-7541-4048-be3a-0f29476e91ea | 4 | 1 | 0 | 1 |
| 8c03dfed-a9be-4f24-bddb-6678c3021095 | 14 | 0 | 0 | 10 |
| 9a93bb2b-8181-4fdc-8c26-1d7043d9956f | 1 | 0 | 0 | 0 |
| d1d44554-755e-412d-ba9a-4a7065dcccef | 10 | 0 | 0 | 0 |

## Références de configuration invalides

| kind | references_invalides |
| --- | --- |
| connaissances | 0 |
| medias | 0 |

## Sources activées sur les chatbots

| connaissances | photos | liens | chatbots |
| --- | --- | --- | --- |
| false | false | false | 2 |
| true | false | false | 10 |
| true | true | false | 1 |
| true | true | true | 7 |

## Fiches existantes

| organization_id | total | modeles_utilises | archivees | plus_ancienne | plus_recente |
| --- | --- | --- | --- | --- | --- |
| 00000000-0000-0000-0000-000000000025 | 19 | 6 | 4 | 2026-10-25 | 2026-11-19 |
| 8c03dfed-a9be-4f24-bddb-6678c3021095 | 1 | 1 | 0 | 2026-11-13 | 2026-11-13 |

## Lecture pour la migration

- Les connaissances et médias sont majoritairement scopés par 'chatLinkIds'.
- Une portée au niveau du modèle ne peut donc pas être appliquée sans override de compatibilité par fiche.
- Les configurations qui sélectionnent des connaissances ou médias doivent être converties vers les identifiants de fiches.
- Les catégories sont réparties entre trois tables d’association : media, connaissance et lien.
- Les photos doivent conserver leur clé de stockage, leur type MIME et leur taille.
- Aucun identifiant legacy n’existe encore : le mapping devra être créé pendant le backfill.
- Aucun modèle de fiche par défaut n’existe encore.
