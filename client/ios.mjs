// The app for an iPhone or an iPad, signed for those that its profile names, and sent to a Hangar to install it from:
//
//   QUICKSILVER_IOS_TEAM_ID=… QUICKSILVER_IOS_PROFILE=… mise run client-ios                       → client/target/ios/Quicksilver.ipa
//   … mise run client-ios -- --hangar https://hangar.example --notes "What is new"      and there as well
//   … mise run client-testflight -- --notes "What to test"                              for the App Store, and to TestFlight
//   … mise run client-testflight -- --notes "What to test" --review                     and to Apple's review, for people outside the account
//   … mise run client-ios -- --review                                                   the build that TestFlight has, to that review
//
// Who signs is no business of this repository's, so all of it is said from outside:
//   QUICKSILVER_IOS_TEAM_ID      the Apple developer team
//   QUICKSILVER_IOS_PROFILE      the name of a provisioning profile on the Mac that covers the app's identifier
//   QUICKSILVER_IOS_BUNDLE_ID    that identifier, if the profile does not cover the one in tauri.conf.json
//   QUICKSILVER_IOS_CERTIFICATE  what signs ("Apple Distribution"), from a keychain that is open
//   QUICKSILVER_IOS_METHOD       how Xcode exports it ("release-testing", which is for devices the profile names)
//   QUICKSILVER_IOS_BEFORE       a line of bash for the Mac that may say any of these there, and opens the keychain
//   QUICKSILVER_APP_DOMAINS      the servers whose https links open in the app, as in "quicksilver.example.com,b.example.com". The
//                                profile has to have Apple's "Associated Domains" (client/links.mjs)
//   QUICKSILVER_APP_SERVER       the server that the app offers to whoever has none yet, as in "https://quicksilver.example.com" (client/ui.mjs)
//   QUICKSILVER_ASC_KEY          TestFlight only: the file on the Mac with a key of App Store Connect's API, with its
//   QUICKSILVER_ASC_KEY_ID       id and
//   QUICKSILVER_ASC_ISSUER_ID    issuer. It stays on the Mac.
//   QUICKSILVER_REVIEW_SIGN_IN   how Apple's reviewer gets in at that server, if it does not let anybody sign up
//   QUICKSILVER_MAC              the Mac to do it on, if it is not this one (client/mac.mjs)
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { domains } from "./links.mjs";
import { client, mac, quoted, xcode } from "./mac.mjs";

const { values: asked } = parseArgs({ options: { hangar: { type: "string" }, app: { type: "string", default: "quicksilver" }, notes: { type: "string", default: "" }, version: { type: "string" }, testflight: { type: "boolean" }, review: { type: "boolean" } } });
const before = process.env.QUICKSILVER_IOS_BEFORE ?? ":";
const names = ["TEAM_ID", "PROFILE", "BUNDLE_ID", "CERTIFICATE", "METHOD"];
const given = names.filter((name) => process.env[`QUICKSILVER_IOS_${name}`]).map((name) => `export QUICKSILVER_IOS_${name}=${quoted(process.env[`QUICKSILVER_IOS_${name}`])}`).join("\n");
const sign = Object.fromEntries(mac(`${given}\n${before}\n${names.map((name) => `echo "${name}=\${QUICKSILVER_IOS_${name}:-}"`).join("\n")}`).split("\n").slice(-names.length).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
if (!sign.TEAM_ID || !sign.PROFILE) throw new Error("Signing takes QUICKSILVER_IOS_TEAM_ID and QUICKSILVER_IOS_PROFILE: see client/ios.mjs.");

/** Have `app-store.mjs` do its part, on the Mac. */
const appStore = (ask) => console.log(mac(`{ ${before}
} >/dev/null
: "\${QUICKSILVER_ASC_KEY:?}" "\${QUICKSILVER_ASC_KEY_ID:?}" "\${QUICKSILVER_ASC_ISSUER_ID:?}"; export QUICKSILVER_ASC_KEY QUICKSILVER_ASC_KEY_ID QUICKSILVER_ASC_ISSUER_ID
node --input-type=module - ${quoted(JSON.stringify({ ...ask, notes: asked.notes, review: asked.review, signIn: process.env.QUICKSILVER_REVIEW_SIGN_IN, texts: JSON.parse(readFileSync(new URL("testflight.json", import.meta.url), "utf8")) }))} <<'SCRIPT'
${readFileSync(new URL("app-store.mjs", import.meta.url), "utf8")}
SCRIPT`));
if (asked.review) {
  // Apple's reviewer opens the server that the app offers, so it has to be there.
  const server = process.env.QUICKSILVER_APP_SERVER;
  const found = server && await fetch(new URL("/.well-known/quicksilver", server)).then((answer) => answer.json()).catch(() => null);
  if (found?.product !== "quicksilver") throw new Error(`Apple's review takes a server that is there: QUICKSILVER_APP_SERVER is ${server ? `${server}, where no Quicksilver answers` : "not said"}.`);
}
if (asked.review && !asked.testflight) {
  appStore({ bundle: sign.BUNDLE_ID || JSON.parse(readFileSync(new URL("tauri.conf.json", import.meta.url), "utf8")).identifier });
  process.exit();
}

const dir = client();
const out = `${dir}/target/ios`;
const version = asked.version ?? /^version = "(.*)"/m.exec(readFileSync(new URL("Cargo.toml", import.meta.url), "utf8"))[1];
// Every build is newer than the one before it, which is how a phone knows an update.
const build = String(Math.floor(Date.now() / 1000));
const config = { bundle: { iOS: { bundleVersion: build } }, ...(sign.BUNDLE_ID && { identifier: sign.BUNDLE_ID }), version };
// It is signed as it is exported, so that the project has nothing of who signs.
mac(`${xcode(dir, config)}
nice npm run tauri --silent -- ios build --ci --no-sign --archive-only --config ${quoted(JSON.stringify(config))}
rm -rf ${quoted(out)}; mkdir -p ${quoted(out)}
mv gen/apple/build/*.xcarchive ${quoted(out)}/Quicksilver.xcarchive
cp PrivacyInfo.xcprivacy ${quoted(out)}/Quicksilver.xcarchive/Products/Applications/*.app/`);
// An export keeps what the archived app says that it is entitled to, and one that nobody signed says nothing.
if (domains.length > 0) {
  mac(`cd ${quoted(out)}
plutil -convert xml1 -o entitlements.plist - <<'ENTITLEMENTS'
${JSON.stringify({ "com.apple.developer.associated-domains": domains.map((host) => `applinks:${host}`) })}
ENTITLEMENTS
codesign --force --sign - --entitlements entitlements.plist Quicksilver.xcarchive/Products/Applications/*.app`);
}
const id = mac(`plutil -extract CFBundleIdentifier raw ${quoted(out)}/Quicksilver.xcarchive/Products/Applications/*.app/Info.plist`);
const options = { method: sign.METHOD || (asked.testflight ? "app-store-connect" : "release-testing"), teamID: sign.TEAM_ID, signingStyle: "manual", signingCertificate: sign.CERTIFICATE || "Apple Distribution", provisioningProfiles: { [id]: sign.PROFILE }, manageAppVersionAndBuildNumber: false };
mac(`${before}
cd ${quoted(out)}
plutil -convert xml1 -o ExportOptions.plist - <<'OPTIONS'
${JSON.stringify(options)}
OPTIONS
nice xcodebuild -exportArchive -archivePath Quicksilver.xcarchive -exportPath . -exportOptionsPlist ExportOptions.plist
mv ./*.ipa Quicksilver.ipa.new; mv Quicksilver.ipa.new Quicksilver.ipa`);
console.log(`${out}/Quicksilver.ipa  ${id} ${version}, build ${build}`);

if (asked.hangar) {
  const at = `--server ${quoted(asked.hangar)}`;
  mac(`PATH="$HOME/.local/bin:$PATH"; cd ${quoted(dir)}
if ! hangar apps get ${at} --slug ${quoted(asked.app)} >/dev/null 2>&1; then
  hangar apps create ${at} --slug ${quoted(asked.app)} --title Quicksilver --bundle-id ${quoted(id)} --team-id ${quoted(sign.TEAM_ID)} --description "The forges you are in, on every Quicksilver server you use"
  hangar apps set-icon ${at} --slug ${quoted(asked.app)} --file icons/iphone/ios/AppIcon-512@2x.png
fi
hangar publish ${at} --app ${quoted(asked.app)} --ipa ${quoted(`${out}/Quicksilver.ipa`)} --notes ${quoted(asked.notes)}`);
  console.log(`${asked.hangar.replace(/\/$/, "")}/apps/${asked.app}`);
}

if (asked.testflight) {
  mac(`{ ${before}
} >/dev/null
xcrun altool --upload-package ${quoted(`${out}/Quicksilver.ipa`)} --api-key "$QUICKSILVER_ASC_KEY_ID" --api-issuer "$QUICKSILVER_ASC_ISSUER_ID" --p8-file-path "$QUICKSILVER_ASC_KEY"`);
  appStore({ bundle: id, build, wait: true });
}
