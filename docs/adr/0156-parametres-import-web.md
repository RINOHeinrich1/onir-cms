# 0156. Paramètres d’import et d’analyse web par organisation

- **Statut** : Proposé
- **Date** : 2026-12-04
- **Référence** : ADR-0038, ADR-0154

## Contexte

L’import de connaissances et la génération de chatbot par IA utilisent le même
crawler borné. Les limites de caractères, de pages, de profondeur, de taille de
page et de timeout sont actuellement codées en dur.

Les utilisateurs voient le message :

> Le contenu du site a été tronqué pour rester dans les limites.

Sans possibilité de comprendre ni ajuster la limite, ce comportement est opaque.

## Décision

Ajouter des réglages d’organisation, accessibles dans :

```text
/configuration?tab=ia
→ Imports web et budget de récupération
```

Réglages :

```text
maxChars       : 4 000..200 000   défaut 40 000
maxPages       : 1..20            défaut 5
maxDepth       : 0..3             défaut 1
maxPageBytes   : 1..5 Mio         défaut 1 Mio
timeoutMs      : 5..60 s          défaut 10 s
```

Presets UI :

- Standard : 40 000 / 5 / 1 / 1 Mio / 10 s ;
- Étendu : 100 000 / 20 / 3 / 2 Mio / 15 s ;
- Personnalisé.

Les valeurs sont stockées dans une table dédiée
`organization_web_import_settings`, avec une ligne par organisation.

Le crawler utilise les paramètres de l’organisation si présents, sinon les
valeurs par défaut. Le plafond dur côté plateforme reste hors périmètre de ce
lot.

## Conséquences

- Migration additive `0119_organization_web_import_settings.sql`.
- Nouveau repository et cas d’usage de lecture/écriture.
- Nouvelle API `GET/PATCH /api/organization/web-import-settings`.
- Nouvelle carte dans `/configuration?tab=ia`.
- Extension de `WebsiteCrawlOptions` avec `maxChars`, `maxPageBytes`, `timeoutMs`.
- Les imports de connaissances et la génération IA utilisent les paramètres de
  l’organisation.
- Aucun changement du contenu métier des fiches.
- Aucun plafond dur plateforme pour l’instant.

## Hors périmètre

- Limite dure globale super-admin.
- Crawl JavaScript.
- Nouvelle politique SSRF.
- Streaming de crawl.

## Complément du 5 décembre 2026 — Récupération et analyse IA

La carte de configuration décrit un budget de **récupération par site**, non
un budget de prompt. Les réglages sont transmis aussi au builder conversationnel
(`api/chatbots/ai/builder/deps.ts`), qui utilisait auparavant les valeurs de
secours. Le formulaire historique `ChatbotAiAssistPanel` n'envoie plus de
surcharge implicite de pages ou de profondeur : une valeur vide hérite du
réglage organisationnel ; les surcharges explicites restent compatibles avec
l'API (dont la profondeur zéro). Elles sont toujours bornées par les limites
techniques existantes. Les réglages organisationnels restent des valeurs par
défaut, pas un nouveau mécanisme de quotas ni un plafond super-admin.

La génération utilise au maximum 45 000 caractères cumulés de contexte
site/documents, hors instructions, brief et marqueurs de troncature. Le site
seul peut utiliser tout ce budget. En présence de documents, le site conserve
jusqu'à 20 000 caractères si les documents occupent le reste ; le budget non
utilisé est disponible pour l'autre catégorie. Le volume du prompt peut donc
augmenter volontairement par rapport aux anciennes limites indépendantes de
20 000 et 24 000 caractères. L'extraction de connaissances conserve ses limites
existantes de 8 000 caractères par source et 45 000 caractères cumulés ; le
contenu récupéré au-delà n'est pas systématiquement soumis à l'IA. Les limites
des connaissances candidates produites restent inchangées.

Le résultat expose de manière additive `analysisChars` (contexte transmis,
libellés inclus, hors instructions et marqueurs), `analysisTruncated` et
`retrievalTruncated`. Le booléen historique `truncated` est vrai si l'une de ces
étapes tronque le contenu. Le crawler signale aussi les corps HTML tronqués et
le nombre de pages atteint lorsqu'il reste des URL non visitées. La profondeur
choisie est une limite de périmètre, non une garantie d'exhaustivité du site.
Les erreurs réseau restent signalées par les avertissements existants.

Non-régression : aucun changement des paramètres persistés, de la migration
0119, des formats de données ou du contrat conversationnel public ; aucun
nouvel appel IA. Les limites en caractères ne garantissent pas la capacité en
tokens de chaque fournisseur. Une analyse exhaustive en plusieurs lots ferait
l'objet d'une décision distincte, avec budget de coûts et déduplication.
