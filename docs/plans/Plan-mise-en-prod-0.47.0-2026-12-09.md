# Plan de mise en production — ONIR-CMS 0.47.0 et landing

Date : 2026-12-09
Statut : préparation, aucun déploiement production effectué.

## Contexte

- ONIR-CMS production actuelle : `0.46.0`.
- Branche candidate : `chore/09c-contracts`, HEAD `7a68a96`, 131 commits au-dessus de `origin/main`.
- Version cible proposée : `0.47.0`.
- Landing : dépôt `onir-cms-landing`, branche `main`, HEAD `fc4ff41`, déploiement production manuel.
- Backoffice commercial : `https://backoffice.onir-cms.tech` (DNS `167.114.72.57`, HTTP `307` vers authentification).
- Production landing : `https://onir-cms.tech`.
- Préproduction : `https://preprod-cms.onirtech.com` (Basic Auth).

## Phase 0 — Validation préalable

- [ ] Planifier une fenêtre de maintenance ou geler les écritures.
- [ ] Vérifier les accès GHCR, SSH `prod_node1`, `prod_node2`, `prod_haproxy`.
- [ ] Vérifier l’accès root au serveur landing.
- [ ] Vérifier l’accès au backoffice commercial.
- [ ] Confirmer la version cible `0.47.0`.
- [ ] Confirmer le mapping `nuit-jade` ↔ `chatbot-mandam 1.4.0`.
- [ ] Confirmer si Expert IA `1.5.2` doit être ajouté au landing.
- [ ] Vérifier que `PRODUCTION_DEPLOY=true` ne sera activé qu’au moment du déploiement.

## Phase 1 — Backup production

**Bloquant : aucun déploiement sans backup restauré et testé.**

- [ ] Dump PostgreSQL complet :
  ```bash
  pg_dump -Fc "$PROD_DATABASE_URL" > /secure/onir-cms-prod-$(date +%F-%H%M).dump
  ```
- [ ] Vérifier la taille et l’intégrité :
  ```bash
  pg_restore --list backup.dump >/dev/null
  ```
- [ ] Restaurer sur une base isolée :
  ```bash
  createdb onir_restore_check
  pg_restore -d onir_restore_check backup.dump
  ```
- [ ] Vérifier que les migrations `0118` à `0130` passent sur cette copie.
- [ ] Vérifier particulièrement :
  - `0122_drop_legacy_template_data.sql`
  - `0127_drop_legacy_media_connaissances.sql`
  - `0128_restore_default_fiche_models.sql`
- [ ] Sauvegarder les fichiers de stockage média.
- [ ] Conserver le backup applicatif précédent.

## Phase 2 — Release candidate ONIR-CMS

- [ ] Créer une PR `chore/09c-contracts` → `main`.
- [ ] Vérifier le diff : 131 commits, 628 fichiers, migrations incluses.
- [ ] Fusionner uniquement après CI verte.
- [ ] Laisser release-please générer `0.47.0`, ou préparer la version manuellement.
- [ ] Vérifier :
  ```text
  package.json = 0.47.0
  .release-please-manifest.json = 0.47.0
  ```
- [ ] Exécuter sur le commit de release :
  ```bash
  npm run typecheck
  npm run lint
  npm test
  npm run test:integration
  npm run build
  npm run test:e2e
  ```
- [ ] Vérifier les migrations sur une base restaurée.
- [ ] Vérifier Search V2 désactivé :
  ```text
  ONIR_SEARCH_V2_ENABLED=0
  ONIR_SEARCH_V2_ORGANIZATIONS=
  ```
- [ ] Vérifier les nouvelles variables :
  ```text
  ONIR_CUSTOM_FILE_EXTENSIONS
  RUNTIME_CACHE_MODEL_ENABLED
  RUNTIME_CACHE_MODEL_WARM_ENABLED
  RUNTIME_CACHE_MODEL_TTL_MS
  ```

## Phase 3 — Publication de l’image

- [ ] Créer et pousser le tag :
  ```bash
  git tag v0.47.0
  git push origin v0.47.0
  ```
- [ ] Vérifier `release.yml`.
- [ ] Vérifier GHCR :
  ```text
  ghcr.io/rinoheinrich1/onir-cms:0.47.0
  ghcr.io/rinoheinrich1/onir-cms:0.47.0-migrate
  ```

## Phase 4 — Préproduction finale

- [ ] Déployer `0.47.0` en préproduction.
- [ ] Vérifier les migrations sur une copie représentative de production.
- [ ] Vérifier les conversations collect / inform / hybrid.
- [ ] Vérifier les sources génériques et les ressources signées.
- [ ] Vérifier la révocation des ressources.
- [ ] Vérifier la reprise inter-nœuds.
- [ ] Vérifier l’absence de recherche complémentaire.
- [ ] Vérifier les anciennes conversations et les templates installés.
- [ ] Faire un test de rollback applicatif.

## Phase 5 — Déploiement ONIR-CMS production

- [ ] Activer `PRODUCTION_DEPLOY=true`.
- [ ] Lancer le workflow de release.
- [ ] Le blue-green doit :
  - déployer sur le nœud inactif ;
  - exécuter les migrations ;
  - health-check ;
  - basculer HAProxy ;
  - vérifier le second nœud.
- [ ] Vérifier :
  ```text
  https://magic-panel.onir-cms.tech
  https://cms-backoffice.onirtech.com
  ```
- [ ] Vérifier les logs applicatifs, worker et migrations.
- [ ] Rollback avant migration destructive : image précédente.
- [ ] Rollback après migration destructive : restauration PostgreSQL.

## Phase 6 — Préparation landing

Archives à ajouter dans `assets/plugins/` :

```text
starter-1.8.2.onirtech-template
immersive-4.48.0.onirtech-template
natural-world-1.3.0.onirtech-template
pop-design-2.7.0.onirtech-template
nutri-editorial-1.6.0.onirtech-template
mandampro-1.1.0.onirtech-template
chatbot-atelier-2.6.0.onirtech-template
chatbot-mandam-1.4.0.onirtech-template
chatbot-expert-ia-1.5.2.onirtech-template  # si retenu
```

À mettre à jour :

- [ ] `src/_data/themeDownloads.js` : noms et SHA-256.
- [ ] `i18n/fr/themes.json`
- [ ] `i18n/en/themes.json`
- [ ] `i18n/mg/themes.json`
- [ ] Descriptions « médias » / « connaissances » → sources et contrats de données.
- [ ] Correspondance `nuit-jade` / `chatbot-mandam`.
- [ ] Ajout éventuel Expert IA.
- [ ] Previews `assets/themes/*.png` si nécessaire.

Validation :

```bash
npm run check:i18n
npm run build
bash -n deploy/*.sh
```

## Phase 7 — Déploiement landing production

Sauvegarde :

```bash
cp -a /var/www/onir-cms-landing /var/www/onir-cms-landing.pre-0.47.0
```

Build :

```bash
cd /opt/onir-cms-landing
git fetch origin main
git reset --hard origin/main
npm ci --no-audit --no-fund
COMMERCIAL_BACK_URL=https://backoffice.onir-cms.tech npm run build
```

Déploiement statique si Nginx est déjà configuré :

```bash
cd /opt/onir-cms-landing
APP_VERSION=0.47.0 COMMERCIAL_BACK_URL=https://backoffice.onir-cms.tech \
  sudo -E ./deploy/deploy.sh
```

Mise à jour Nginx/certificats si nécessaire :

```bash
cd /opt/onir-cms-landing
APP_VERSION=0.47.0 COMMERCIAL_BACK_URL=https://backoffice.onir-cms.tech \
  sudo -E ./deploy/apply-production.sh
```

Attention : `apply-production.sh` peut aussi relancer `/opt/onir-cms/deploy.sh`. Ne pas redéployer l’application une seconde fois si le blue-green est déjà terminé.

## Phase 8 — Vérifications landing production

- [ ] `https://onir-cms.tech/`
- [ ] `https://onir-cms.tech/themes/`
- [ ] `https://onir-cms.tech/themes/starter/`
- [ ] `https://onir-cms.tech/themes/immersive/`
- [ ] `https://onir-cms.tech/themes/natural-world/`
- [ ] `https://onir-cms.tech/themes/pop-design/`
- [ ] `https://onir-cms.tech/themes/nutri-editorial/`
- [ ] `https://onir-cms.tech/themes/mandampro/`
- [ ] `https://onir-cms.tech/themes/atelier/`
- [ ] `https://onir-cms.tech/en/themes/`
- [ ] `https://onir-cms.tech/mg/endrika/`
- [ ] Vérifier chaque bouton Télécharger et son SHA.
- [ ] Vérifier les aperçus et les métadonnées SEO.
- [ ] Vérifier que les anciens téléchargements restent accessibles.

## Phase 9 — Rollback

ONIR-CMS :

- [ ] Conserver l’image `0.46.0`.
- [ ] Rollback image avant migration destructive.
- [ ] Restauration PostgreSQL après migration destructive.
- [ ] Documenter le retour HAProxy.

Landing :

- [ ] Restaurer `/var/www/onir-cms-landing.pre-0.47.0`.
- [ ] Recharger Nginx.
- [ ] Vérifier `/themes/` et les trois locales.

## Ordre final

```text
1. Backup + test de restauration
2. PR + CI + release 0.47.0
3. Image GHCR
4. Préproduction finale
5. Blue-green ONIR-CMS
6. Vérifications application
7. Mise à jour landing + build
8. Déploiement landing
9. Vérifications /themes + téléchargements
10. Surveillance et clôture
```

## État d’avancement au 2026-12-09

- [x] Backoffice commercial vérifié : `https://backoffice.onir-cms.tech` (`307`).
- [x] Backup production réalisé :
  - fichier : `/tmp/opencode/onir-cms-prod-before-0.47.0-20261209T113520Z.dump`
  - taille : 1,5 Mio
  - SHA-256 : `9e23325fbf55f94aefac4db02d36d10059269aed8301c7f1bbdc48593682eba7`
- [x] `pg_restore --list` OK.
- [x] Restauration sur `onir_prod_restore_check` : 75 tables restaurées.
- [x] État production restauré : 128 migrations, dernière `0129_runtime_cache_revisions.sql`.
- [x] Migration `0130_fiche_draft_temporary.sql` testée avec succès sur la base restaurée.
- [ ] Sauvegarde du stockage média non encore réalisée.
- [x] Validation candidate : typecheck, lint et build OK.
- [x] Tests unitaires : 241 fichiers / 1 460 tests OK.
- [x] Tests d’intégration PostgreSQL : 30 fichiers / 151 tests OK.
- [x] Playwright : 16 tests réussis, 8 ignorés, 0 échec.
- [ ] Release `0.47.0` non encore créée.
- [ ] Landing non modifiée.
