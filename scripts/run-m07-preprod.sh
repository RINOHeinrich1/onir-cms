#!/usr/bin/env bash
# Copy this kit into the repository root before running. No other e2e tests.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
case "${1:-}" in
  providers|seed|cleanup)
    exec ./node_modules/.bin/tsx scripts/m07-preprod-fixture.ts "$1"
    ;;
  ui|off|on)
    export M07_PHASE="$1"
    export M07_REPORT_FILE="${M07_REPORT_FILE:-/tmp/onir-m07-report-${1}.json}"
    test -r "${M07_FIXTURE_FILE:-/tmp/onir-m07-fixture.json}"
    exec ./node_modules/.bin/playwright test --config=playwright.m07.config.ts "${@:2}"
    ;;
  list)
    export M07_PHASE=on
    exec ./node_modules/.bin/playwright test --config=playwright.m07.config.ts --list
    ;;
  *)
    printf '%s\n' 'Usage: bash scripts/run-m07-preprod.sh providers|seed|ui|off|on|cleanup|list' >&2
    exit 2
    ;;
esac
