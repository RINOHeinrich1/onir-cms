# ADR 0168 — Search V2 : planificateur IA contraint sur PostgreSQL

## Statut

**Refusé** — proposition non implémentée, remplacée par [ADR 0169](./0169-search-v2-recherche-declarative-bornee.md).

Décision du 2026-12-06 : conserver le principe IA + compilation SQL sûre, mais
écarter les prérequis d’indexation et de cache, le fallback automatique et la
reprise sur résultat vide. Voir ADR 0169 pour la décision applicable. Le reste
de ce document est conservé à titre historique.

## Date

2026-12-06.

## Références

ADR 0068 (missions et sources), ADR 0141 (stratégies de récupération),
ADR 0149 (politiques d'exploitation des champs), ADR 0151 (sources imbriquées),
ADR 0167 (limites de candidats).

## Contexte

Recherche V1 (`mode: "search"`) est un classement lexical en mémoire. Elle charge
toutes les fiches autorisées, construit tous les candidats, puis applique un score
de présence de tokens. Elle ne s'appuie ni sur un index PostgreSQL, ni sur une
recherche plein texte, ni sur une pondération de champs.

Cette méthode reste utile pour les petits volumes, les recherches exactes et les
environnements sans budget IA. Elle n'est pas adaptée à des volumes importants,
aux formulations naturelles et à un contexte fortement multilingue.

Le mode `index` reste la méthode la plus précise lorsque le nombre de candidats
est maîtrisé : le LLM choisit directement parmi des titres et valeurs d'index.
Search V2 doit donc compléter l'index, pas le remplacer.

## Décision

Search V2 est un **planificateur de recherche assisté par IA**, exécuté sur
PostgreSQL, mais **sans SQL libre ni regex libre générés par le modèle**.

```text
schéma + statistiques
-> LLM planificateur
-> plan JSON validé
-> compilateur SQL paramétré
-> exécution PostgreSQL bornée
-> candidats
-> sélection finale éventuelle par index IA
```

### 1. Catalogue de schéma

Le serveur expose au planificateur uniquement :

- les champs du modèle autorisés ;
- leur type ;
- leur rôle d'index ;
- les politiques `fieldUsage` ;
- des statistiques agrégées ;
- éventuellement la langue dominante ;
- des valeurs distinctes anonymisées.

Aucune fiche complète, aucun contenu brut client, aucun secret.

### 2. Plan JSON, pas SQL libre

Le LLM produit un plan structuré :

```json
{
  "language": "fr",
  "queries": [
    {
      "field": "titre",
      "operator": "contains",
      "values": ["appartement", "logement"],
      "boost": 3
    }
  ],
  "limit": 100
}
```

Le plan est validé puis compilé en SQL paramétré. Le modèle ne peut jamais
choisir une table, une colonne système, une jointure libre, une fonction SQL ou
une expression arbitraire.

### 3. Champs et opérateurs en liste blanche

Les champs sont limités au modèle et aux politiques d'exploitation. Les
opérateurs sont fermés :

```text
eq, neq, contains, startsWith, gt, gte, lt, lte, empty, notEmpty, in
```

Les recherches texte utilisent en priorité les capacités PostgreSQL :

- plein texte ;
- trigrammes ;
- préfixes ;
- normalisation de langue.

Les regex ne sont admises que si un moteur sûr, borné et sans backtracking
exponentiel est disponible. Une regex générée par LLM n'est jamais exécutée
telle quelle.

### 4. Variantes et synonymes

Le planificateur peut proposer des variantes multilingues et des synonymes.

Règles :

- les termes originaux restent prioritaires ;
- nombre de variantes borné ;
- déduplication ;
- aucun remplacement complet de la requête utilisateur ;
- les synonymes ne doivent pas élargir les champs autorisés ;
- les résultats sont fusionnés et dédupliqués.

### 5. Exécution parallèle bornée

Les requêtes peuvent être exécutées en parallèle dans une limite stricte :

- nombre de requêtes ;
- connexions PostgreSQL ;
- durée ;
- volume retourné ;
- tokens consommés.

Le pool applicatif ne doit pas être saturé. Une requête globale ou un petit
ensemble de requêtes contrôlées est préférable à N requêtes indépendantes.

### 6. Reprise contrôlée

Une reprise est autorisée uniquement pour :

- un plan invalide ;
- une erreur de compilation ;
- un résultat vide après une requête valide.

Limites :

```text
1 reprise maximum
budget temps et tokens borné
pas de boucle
fallback final vers Recherche V1 ou Index
```

### 7. Langue et échantillonnage

La langue peut être détectée à partir de statistiques et d'échantillons agrégés,
jamais en envoyant des fiches complètes au LLM.

Un modèle peut contenir plusieurs langues. La stratégie doit alors :

- détecter la langue de la question ;
- privilégier les champs et variantes correspondants ;
- ne pas exclure les autres langues sans décision explicite.

### 8. Classement et résultats

Search V2 doit séparer :

```text
vivier de candidats
classement
résultats finaux
```

Le classement peut combiner :

- couverture des termes ;
- phrase exacte ;
- champ pondéré ;
- proximité ;
- rareté du terme ;
- score plein texte ;
- similarité trigram.

La sélection finale peut rester confiée à l'index IA pour préserver la précision.

### 9. Fallback obligatoire

Search V2 ne doit jamais être un point de panne unique :

```text
Search V2 en erreur ou vide
-> Recherche V1
-> Index IA
-> réponse sans contexte
```

Les fallbacks sont tracés et bornés.

### 10. Sécurité

Contrôles obligatoires :

- organisation et lien imposés côté serveur ;
- portée et `fieldUsage` avant planification ;
- lecture seule ;
- requêtes paramétrées ;
- timeout SQL ;
- limite de lignes ;
- aucune écriture ;
- aucune jointure libre ;
- aucune fonction dangereuse ;
- aucune regex non bornée ;
- aucun SQL brut dans les logs ou les prompts ;
- audit des plans et des erreurs.

### 11. Performance et cache

Search V2 doit réduire la charge, pas l'augmenter.

Prérequis :

- index plein texte ou trigram ;
- table de documents de recherche par modèle si nécessaire ;
- filtres avant transfert ;
- cache des plans et des résultats ;
- cache du schéma ;
- mesure de la latence et du coût ;
- limites de concurrence.

### 12. Évaluation

Search V2 doit être comparé à Recherche V1 et à Index sur un jeu de requêtes
représentatif :

- requêtes multilingues ;
- fautes de frappe ;
- synonymes ;
- phrases exactes ;
- requêtes vides ;
- requêtes ambiguës ;
- volumes variables.

Métriques :

```text
recall@5
precision@5
latence
coût par recherche
taux de plans invalides
taux de fallback
```

Aucune généralisation de Search V2 sans mesure comparative.

## Hors périmètre

- implémentation de Search V2 ;
- embeddings et recherche vectorielle ;
- refonte du mode Index ;
- modification des contrats de templates ;
- modification du runtime conversationnel ;
- migration SQL ;
- interface d'administration.

## Conséquences

### Positives

- recherche exécutée en base ;
- réduction du volume transféré ;
- meilleure tolérance multilingue ;
- variantes et synonymes contrôlés ;
- complémentarité avec l'index IA ;
- fallback économique conservé.

### Négatives et risques

- complexité de planification et de validation ;
- coût et latence d'un appel LLM supplémentaire ;
- dépendance à la qualité des statistiques de schéma ;
- risque de requêtes PostgreSQL coûteuses ;
- nécessité d'index de recherche dédiés ;
- évaluation obligatoire avant activation ;
- risque de fuite de données par échantillonnage mal encadré.

## Alternatives écartées

- **Text2SQL libre généré par le LLM** : risque d'injection, de fuite et de
  requêtes destructrices.
- **Regex libres générées par le LLM** : risque de ReDoS et de scans complets.
- **Embeddings immédiats** : coût et complexité sans bénéfice démontré dans le
  contexte actuel.
- **Conserver uniquement Recherche V1** : ne répond pas aux volumes et au
  multilinguisme.
- **Remplacer l'index par Search V2** : perte de la précision de sélection
  directe par le LLM.

## Décisions ouvertes

1. Faut-il exposer Search V2 comme mode distinct ou comme évolution interne de
   `search` ?
2. La sélection finale doit-elle toujours passer par l'index IA, ou Search V2
   peut-il retourner directement les résultats ?
3. Quel niveau de regex contrôlée est réellement nécessaire ?
4. Quels index PostgreSQL sont suffisants selon les volumes réels ?
5. Quelle politique de cache et de rétention des plans ?
6. Quelle place pour les embeddings après évaluation ?
