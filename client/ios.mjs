// The app for an iPhone or an iPad, signed for those that its profile names:
//
//   QUICKSILVER_IOS_TEAM_ID=… QUICKSILVER_IOS_PROFILE=… QUICKSILVER_IOS_BUNDLE_ID=… mise run client-ios → client/target/ios/Quicksilver.ipa
//   … mise run client-ios -- --version 1.2.3                            with another version than the one in Cargo.toml
//
// Whose app it is and who signs it is no business of this repository's, so all of it is said from outside:
//   QUICKSILVER_IOS_TEAM_ID      the Apple developer team
//   QUICKSILVER_IOS_BUNDLE_ID    the app's identifier, which Apple gives to one team alone
//   QUICKSILVER_IOS_PROFILE      the name of a provisioning profile on the Mac that covers that identifier
//   QUICKSILVER_IOS_CERTIFICATE  what signs ("Apple Distribution"), from a keychain that is open
//   QUICKSILVER_IOS_METHOD       how Xcode exports it: "release-testing", which is for devices the profile names, or "app-store-connect"
//   QUICKSILVER_IOS_BEFORE       a line of bash for the Mac that may say any of these there, and opens the keychain
//   QUICKSILVER_APP_DOMAINS      the servers whose https links open in the app, and whose passkeys it makes and uses itself, as in
//                                "quicksilver.example.com,b.example.com". The profile has to have Apple's "Associated Domains" (client/links.mjs)
//   QUICKSILVER_APP_SERVER       the server that the app offers to whoever has none yet, as in "https://quicksilver.example.com" (client/ui.mjs)
//   QUICKSILVER_MAC              the Mac to do it on, if it is not this one (client/mac.mjs)
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { domains, entitlements, outdated, plugins } from "./links.mjs";
import { client, mac, quoted, xcode } from "./mac.mjs";

const { values: asked } = parseArgs({ options: { version: { type: "string" } } });
const before = process.env.QUICKSILVER_IOS_BEFORE ?? ":";
const names = ["TEAM_ID", "PROFILE", "BUNDLE_ID", "CERTIFICATE", "METHOD"];
const given = names.filter((name) => process.env[`QUICKSILVER_IOS_${name}`]).map((name) => `export QUICKSILVER_IOS_${name}=${quoted(process.env[`QUICKSILVER_IOS_${name}`])}`).join("\n");
const sign = Object.fromEntries(mac(`${given}\n${before}\n${names.map((name) => `echo "${name}=\${QUICKSILVER_IOS_${name}:-}"`).join("\n")}`).split("\n").slice(-names.length).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
if (!sign.TEAM_ID || !sign.PROFILE || !sign.BUNDLE_ID) throw new Error("Signing takes QUICKSILVER_IOS_TEAM_ID, QUICKSILVER_IOS_PROFILE and QUICKSILVER_IOS_BUNDLE_ID: see client/ios.mjs.");

const dir = client();
const out = `${dir}/target/ios`;
const version = asked.version ?? /^version = "(.*)"/m.exec(readFileSync(new URL("Cargo.toml", import.meta.url), "utf8"))[1];
// Every build is newer than the one before it, which is how a phone knows an update.
const build = String(Math.floor(Date.now() / 1000));
const config = { plugins, bundle: { iOS: { bundleVersion: build } }, identifier: sign.BUNDLE_ID, version };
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
${JSON.stringify(entitlements())}
ENTITLEMENTS
codesign --force --sign - --entitlements entitlements.plist Quicksilver.xcarchive/Products/Applications/*.app`);
}
const options = { method: sign.METHOD || "release-testing", teamID: sign.TEAM_ID, signingStyle: "manual", signingCertificate: sign.CERTIFICATE || "Apple Distribution", provisioningProfiles: { [sign.BUNDLE_ID]: sign.PROFILE }, manageAppVersionAndBuildNumber: false };
mac(`${before}
cd ${quoted(out)}
plutil -convert xml1 -o ExportOptions.plist - <<'OPTIONS'
${JSON.stringify(options)}
OPTIONS
nice xcodebuild -exportArchive -archivePath Quicksilver.xcarchive -exportPath . -exportOptionsPlist ExportOptions.plist
mv ./*.ipa Quicksilver.ipa.new; mv Quicksilver.ipa.new Quicksilver.ipa`);
console.log(`${out}/Quicksilver.ipa  ${sign.BUNDLE_ID} ${version}, build ${build}`);
// An iPhone that installs the app before that refuses it the server's passkeys until the next update.
for (const { host, until } of await outdated(`${sign.TEAM_ID}.${sign.BUNDLE_ID}`).catch((error) => (console.warn(`Apple's copies of the servers' files were not read: ${error.message}`), []))) {
  console.warn(`${process.env.GITHUB_ACTIONS ? "::warning::" : ""}Apple still hands out a file of ${host} that does not name this app for passkeys and links. Install this build after ${until.toISOString()}, or the app has the browser make passkeys until its next update.`);
}
