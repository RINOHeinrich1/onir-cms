#!/usr/bin/env bash
# Local generator smoke + three real generated stacks. No publish.
set -euo pipefail
umask 077
root="$(pwd -P)"
test -f packages/create-onirtech-template/bin/create-onirtech-template.mjs
test -f packages/template-sdk/dist/index.js
test -x node_modules/.bin/playwright
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
node packages/create-onirtech-template/bin/smoke-create-template.mjs
# Local tarball, not npm publish; avoid symlink/peer resolution across stacks.
(cd packages/template-sdk && npm pack --ignore-scripts --pack-destination "$tmp")
sdk="$tmp/onirtech-template-sdk-0.5.0.tgz"
test -f "$sdk"
for stack in vanilla react vue; do
  (
    cd "$tmp"
    node "$root/packages/create-onirtech-template/bin/create-onirtech-template.mjs" "demo-$stack" --stack "$stack"
    cd "demo-$stack"
    # Use the exact local SDK source build, never a published substitute.
    npm pkg set "dependencies.@onirtech/template-sdk=file:$sdk"
    npm install --no-audit --no-fund
    npm test
    if [[ "$stack" != vanilla ]]; then npm run build; fi
    npm run validate
    npm run pack
  )
done
# Build/validate/pack above are for the default generated templates. The
# opt-in mock account test edits only disposable manifests, not release artifacts.
export ONIR_ACCOUNT_M05_HARNESS_DIR="$tmp"
E2E_BASE_URL=http://127.0.0.1:1 node_modules/.bin/playwright test tests/e2e/registered-account-m05-harness.spec.ts --workers=1 --retries=0
