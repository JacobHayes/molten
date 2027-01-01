#!/bin/bash
# The app for a Mac as a release has it, on a Mac of GitHub's: target/release/bundle/Quicksilver-macos-arm64.dmg, or
# Quicksilver-macos-arm64-unsigned.dmg where nothing was given to sign it with. .github/workflows/release.yml calls it,
# and docs/client.md ("For a Mac") says where each of the five secrets comes from.
#
#   macos-release.sh [version]
set -euo pipefail

given=0 missing=()
for name in MACOS_CERTIFICATE MACOS_CERTIFICATE_PASSWORD APP_STORE_CONNECT_KEY APP_STORE_CONNECT_KEY_ID APP_STORE_CONNECT_ISSUER_ID; do
  if [ -n "${!name:-}" ]; then given=$((given + 1)); else missing+=("$name"); fi
done
if [ "$given" = 5 ]; then
  name=Quicksilver-macos-arm64
  # By the names that Tauri has for them. It finds who signs in the certificate.
  export APPLE_CERTIFICATE=$MACOS_CERTIFICATE APPLE_CERTIFICATE_PASSWORD=$MACOS_CERTIFICATE_PASSWORD
  export APPLE_API_KEY=$APP_STORE_CONNECT_KEY_ID APPLE_API_ISSUER=$APP_STORE_CONNECT_ISSUER_ID APPLE_API_KEY_PATH="$RUNNER_TEMP/app-store-connect.p8"
  trap 'rm -f "$APPLE_API_KEY_PATH"' EXIT
  (umask 077; printf '%s\n' "$APP_STORE_CONNECT_KEY" > "$APPLE_API_KEY_PATH")
elif [ "$given" = 0 ]; then
  name=Quicksilver-macos-arm64-unsigned
  echo "::notice::No secrets to sign the app with, so it is $name.dmg"
  # This seals the app without saying who did. A Mac calls one that is not sealed damaged, and offers no way to open it.
  export APPLE_SIGNING_IDENTITY=-
else
  echo "::error::Signing takes all five secrets, and there is nothing for: ${missing[*]}" >&2
  exit 1
fi
unset MACOS_CERTIFICATE MACOS_CERTIFICATE_PASSWORD APP_STORE_CONNECT_KEY

bundle=target/release/bundle
rm -rf "$bundle" # the cache brings it back
version=()
if [ -n "${1:-}" ]; then version=(--config "{\"version\":\"$1\"}"); fi
npm run tauri --silent -- build --ci --bundles app,dmg ${version[@]+"${version[@]}"}

mv "$bundle"/dmg/*.dmg "$bundle/$name.dmg"
# What somebody who downloads it gets, and what their Mac will ask of it.
at=$(mktemp -d)
hdiutil attach -quiet -nobrowse -readonly -mountpoint "$at" "$bundle/$name.dmg"
codesign --verify --deep --strict "$at/Quicksilver.app"
codesign --display --verbose=2 "$at/Quicksilver.app"
if [ "$given" = 5 ]; then
  xcrun stapler validate "$at/Quicksilver.app"
  spctl --assess --type execute --verbose "$at/Quicksilver.app"
fi
hdiutil detach -quiet "$at"
