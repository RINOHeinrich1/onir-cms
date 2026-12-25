#!/usr/bin/env bash
# Run only from root of the ONIR-CMS checkout, on two built local test nodes.
set -euo pipefail
umask 077
: "${ONIR_ACCOUNT_M01_DB_URL:?URL de migration locale requise}"
: "${ONIR_ACCOUNT_M01_CONFIRM_DB:?Nom de la base jetable requis}"
: "${ONIR_ACCOUNT_NODE1:?URL locale nœud 1 requise}"
: "${ONIR_ACCOUNT_NODE2:?URL locale nœud 2 requise}"
# Refuse accidentally outdated source before packing. The actual serving revision
# must be checked separately by the operator: same commit on both running nodes.
git merge-base --is-ancestor e4f1917ec50a0a9aa7020bba0182d5ff43e5a884 HEAD
test -f tests/e2e/registered-account-m01.spec.ts
test -x node_modules/.bin/tsx
test -x node_modules/.bin/playwright
tmp="$(mktemp -d .account-m01-pack.XXXXXXXX)"
trap 'rm -rf -- "$tmp"' EXIT
# Reuse explicitly provided immutable release archives if available.
if [[ -z "${ONIR_ACCOUNT_STARTER_OLD_ARCHIVE:-}" ]]; then
  mkdir -p "$tmp/old"
  git archive 020ec7b5a75e2bdb5302becdc077858b43c48be5 template-kit/template | tar -xf - -C "$tmp/old"
  node template-kit/bin/onirtech-template.mjs pack "$tmp/old/template-kit/template"
  export ONIR_ACCOUNT_STARTER_OLD_ARCHIVE="$tmp/old/template-kit/template/release/starter-1.10.2.onirtech-template"
fi
if [[ -z "${ONIR_ACCOUNT_STARTER_NEW_ARCHIVE:-}" ]]; then
  mkdir -p "$tmp/new"
  if [[ "${ONIR_ACCOUNT_RECIPE:-m01}" == m04 || "${ONIR_ACCOUNT_RECIPE:-m01}" == m05 ]]; then
    cp -a template-kit/template "$tmp/new/template"
    version=1.14.0
  elif [[ "${ONIR_ACCOUNT_RECIPE:-m01}" == m03 ]]; then
    git archive 5cf1ff053698d4f2e22965d8b7822d9e5141207e template-kit/template | tar -xf - -C "$tmp/new"
    mv "$tmp/new/template-kit/template" "$tmp/new/template"
    version=1.13.0
  elif [[ "${ONIR_ACCOUNT_RECIPE:-m01}" == m02 ]]; then
    git archive 52b73f14213519f8e3b669f5699a89885941eda5 template-kit/template | tar -xf - -C "$tmp/new"
    mv "$tmp/new/template-kit/template" "$tmp/new/template"
    version=1.12.0
  else
    git archive e4f1917ec50a0a9aa7020bba0182d5ff43e5a884 template-kit/template | tar -xf - -C "$tmp/new"
    mv "$tmp/new/template-kit/template" "$tmp/new/template"
    version=1.11.0
  fi
  node template-kit/bin/onirtech-template.mjs pack "$tmp/new/template"
  export ONIR_ACCOUNT_STARTER_NEW_ARCHIVE="$tmp/new/template/release/starter-${version}.onirtech-template"
fi
test -f "$ONIR_ACCOUNT_STARTER_OLD_ARCHIVE"
test -f "$ONIR_ACCOUNT_STARTER_NEW_ARCHIVE"
if [[ "${ONIR_ACCOUNT_RECIPE:-m01}" == m05 ]]; then
  cp -a tests/fixtures/account-m05-iframe "$tmp/iframe"
  node template-kit/bin/onirtech-template.mjs pack "$tmp/iframe"
  export ONIR_ACCOUNT_M05_IFRAME_ARCHIVE="$tmp/iframe/release/account-m05-iframe-1.0.0.onirtech-template"
  test -f "$ONIR_ACCOUNT_M05_IFRAME_ARCHIVE"
fi
node_modules/.bin/tsx scripts/account-m01-local.ts
