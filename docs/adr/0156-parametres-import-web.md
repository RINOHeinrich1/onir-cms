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
→ Imports et analyse web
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
