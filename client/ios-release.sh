#!/bin/bash
# The app for an iPhone as a release sends it to TestFlight, on a Mac of GitHub's. .github/workflows/release.yml calls it, and docs/client.md
# ("TestFlight") says where each of the secrets comes from. `ios.mjs` does the work, as it does on a Mac of one's own. This gives it a
# keychain, the profile and the key, which that Mac has already.
#
#   ios-release.sh [version]                    built and signed for the App Store, and looked at: target/ios/Quicksilver.ipa
#   ios-release.sh <version> --testflight ...   the same, and sent: what follows the version goes to ios.mjs
set -euo pipefail

missing=()
for name in IOS_CERTIFICATE IOS_CERTIFICATE_PASSWORD IOS_PROFILE APP_STORE_CONNECT_KEY APP_STORE_CONNECT_KEY_ID APP_STORE_CONNECT_ISSUER_ID; do
  [ -n "${!name:-}" ] || missing+=("$name")
done
if [ ${#missing[@]} -gt 0 ]; then
  echo "::error::An iPhone's app takes these secrets too: ${missing[*]}" >&2
  exit 1
fi
version=${1:-}
version=${version%%-*} # Apple takes three numbers and nothing after them
[ $# -eq 0 ] || shift

umask 077
kept=$(mktemp -d "$RUNNER_TEMP/ios.XXXXXX")
keychain=$kept/signing.keychain-db
trap 'security delete-keychain "$keychain" 2>/dev/null || true; rm -rf "$kept"' EXIT

password=$(openssl rand -hex 24)
security create-keychain -p "$password" "$keychain"
security set-keychain-settings -lut 21600 "$keychain"
security unlock-keychain -p "$password" "$keychain"
base64 -D <<<"$IOS_CERTIFICATE" > "$kept/certificate.p12"
security import "$kept/certificate.p12" -k "$keychain" -P "$IOS_CERTIFICATE_PASSWORD" -T /usr/bin/codesign -T /usr/bin/security -T /usr/bin/xcodebuild
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain" >/dev/null
security list-keychains -d user -s "$keychain" ~/Library/Keychains/login.keychain-db

base64 -D <<<"$IOS_PROFILE" > "$kept/app.mobileprovision"
security cms -D -i "$kept/app.mobileprovision" > "$kept/profile.plist"
about() { plutil -extract "$1" raw "$kept/profile.plist"; }
profiles="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
mkdir -p "$profiles"
cp "$kept/app.mobileprovision" "$profiles/$(about UUID).mobileprovision"
echo "Signed with the profile \"$(about Name)\", which ends $(about ExpirationDate)"

printf '%s\n' "$APP_STORE_CONNECT_KEY" > "$kept/app-store-connect.p8"
QUICKSILVER_IOS_TEAM_ID=$(about TeamIdentifier.0) QUICKSILVER_IOS_PROFILE=$(about Name)
export QUICKSILVER_IOS_TEAM_ID QUICKSILVER_IOS_PROFILE QUICKSILVER_IOS_METHOD=app-store-connect
export QUICKSILVER_ASC_KEY=$kept/app-store-connect.p8 QUICKSILVER_ASC_KEY_ID=$APP_STORE_CONNECT_KEY_ID QUICKSILVER_ASC_ISSUER_ID=$APP_STORE_CONNECT_ISSUER_ID
export QUICKSILVER_APP_DOMAINS=${QUICKSILVER_APP_SERVER#https://}
unset IOS_CERTIFICATE IOS_CERTIFICATE_PASSWORD IOS_PROFILE APP_STORE_CONNECT_KEY

node ios.mjs ${version:+--version "$version"} "$@"

unzip -q target/ios/Quicksilver.ipa -d "$kept/ipa"
codesign --verify --deep --strict "$kept"/ipa/Payload/*.app
codesign --display --verbose=2 "$kept"/ipa/Payload/*.app
