// The app for Android, built on this computer:
//
//   mise -E android run client-android                      → client/target/android/Quicksilver.apk, for any phone, signed
//                                                             with this computer's own debug key
//   … -- --release                                          → the same without what is for finding faults, and
//                                                             Quicksilver.aab, for a store
//   … -- --target x86_64 --drive                            → for an emulator, and to be used by `e2e/client.mjs`
//
// `mise.android.toml` has Java and Android's tools, and this fetches the parts of the SDK it names. The project that
// Gradle builds is made anew each time, as Tauri makes it, with what `android/` has put in.
//
// Who signs is no business of this repository's, so it is said from outside. Without it the debug key signs, whose
// app a store does not take and which one signed otherwise cannot take the place of:
//   QUICKSILVER_ANDROID_KEYSTORE  a keystore, with its password in QUICKSILVER_ANDROID_KEYSTORE_PASSWORD
//   QUICKSILVER_ANDROID_KEY       the name of the key in it, `quicksilver` if not given
//   QUICKSILVER_ANDROID_ID        the app's name to Android, if not the one in tauri.conf.json
//   QUICKSILVER_APP_DOMAINS       the servers whose https links open in the app, with commas between (docs/client.md)
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { domains } from "./links.mjs";

const NDK = "29.0.14206865";
const PARTS = ["platform-tools", "platforms;android-37.0", "build-tools;37.0.0", `ndk;${NDK}`];

const { values: asked } = parseArgs({ options: { release: { type: "boolean" }, drive: { type: "boolean" }, target: { type: "string", multiple: true }, version: { type: "string" } } });
const dir = dirname(fileURLToPath(import.meta.url));
const sdk = process.env.ANDROID_HOME;
if (!sdk) throw new Error("There are no Android tools here: run this as `mise -E android run client-android`.");
const env = { ...process.env, NDK_HOME: join(sdk, "ndk", NDK) };
const run = (name, words, options = {}) => {
  const done = spawnSync(name, words, { cwd: dir, env, stdio: ["ignore", "inherit", "inherit"], ...options });
  if (done.status !== 0) throw new Error(`${name} ${words.slice(0, 3).join(" ")} did not work`);
};

const missing = PARTS.filter((part) => !existsSync(join(sdk, ...part.split(";"))));
if (missing.length > 0) {
  // This asks whether Google's terms for each part are taken, unless they were before.
  run("sdkmanager", missing, { stdio: "inherit" });
}

const version = asked.version ?? /^version = "(.*)"/m.exec(readFileSync(join(dir, "Cargo.toml"), "utf8"))[1];
const id = process.env.QUICKSILVER_ANDROID_ID;
// Every build is newer than the one before it, which is how a phone knows an update. Android counts to 2^31.
const config = JSON.stringify({ version, ...(id && { identifier: id }), bundle: { android: { versionCode: Math.floor(Date.now() / 1000 / 60) } } });
const all = { aarch64: "aarch64-linux-android", armv7: "armv7-linux-androideabi", i686: "i686-linux-android", x86_64: "x86_64-linux-android" };
const targets = asked.target ?? ["aarch64"];
run("rustup", ["target", "add", ...targets.map((target) => all[target])]);

const project = join(dir, "gen/android");
rmSync(project, { recursive: true, force: true });
run("npm", ["run", "tauri", "--silent", "--", "android", "init", "--ci", "--skip-targets-install", "--config", config], { stdio: ["ignore", "ignore", "inherit"] });

// What `android/` has takes the place of the one activity that Tauri makes.
const main = join(project, "app/src/main");
const made = readdirSync(join(main, "java"), { recursive: true }).find((file) => file.endsWith("MainActivity.kt"));
const at = dirname(join(main, "java", made));
const name = /^package (.*)$/m.exec(readFileSync(join(main, "java", made), "utf8"))[1];
rmSync(join(main, "java", made));
writeFileSync(join(at, "Quicksilver.kt"), readFileSync(join(dir, "android/Quicksilver.kt"), "utf8").replace(/^package .*$/m, `package ${name}`));
// Rust calls these by name, which nothing in the project shows.
writeFileSync(join(project, "app/quicksilver.pro"), `-keep class ${name}.*Activity { *; }\n`);

const change = (file, changes) => {
  let text = readFileSync(file, "utf8");
  for (const [from, to] of changes) {
    if (!text.includes(from)) throw new Error(`${file} is not as this expects: there is no ${from}`);
    text = text.replace(from, to);
  }
  writeFileSync(file, text);
};
const link = (data, more = "") => `
            <intent-filter${more}>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                ${data}
            </intent-filter>`;
change(join(main, "AndroidManifest.xml"), [
  // To read a sign-in code off another screen. A phone without a camera can have the app all the same.
  ['<uses-permission android:name="android.permission.INTERNET" />', `<uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.CAMERA" />
    <uses-feature android:name="android.hardware.camera" android:required="false" />`],
  // Opened from the home screen the app is as it was left, and not at its list.
  ['android:launchMode="singleTask"', 'android:launchMode="singleTop"'],
  // A server on a private network may speak plain http. `src/servers.rs` lets no other one.
  ['android:usesCleartextTraffic="${usesCleartextTraffic}"', 'android:usesCleartextTraffic="true"'],
  ["        </activity>\n", `        </activity>

        <activity
            android:configChanges="orientation|keyboardHidden|keyboard|screenSize|locale|smallestScreenSize|screenLayout|uiMode"
            android:launchMode="singleTop"
            android:name=".ServerActivity"
            android:exported="false" />

        <activity
            android:launchMode="singleTask"
            android:excludeFromRecents="true"
            android:theme="@android:style/Theme.Translucent.NoTitleBar"
            android:name=".LinkActivity"
            android:exported="true">${link('<data android:scheme="qs" />')}${domains.map((host) => link(`<data android:scheme="https" android:host="${host}" android:path="/apps/quicksilver/ui/" />`, ' android:autoVerify="true"')).join("")}
        </activity>
`],
]);
const store = process.env.QUICKSILVER_ANDROID_KEYSTORE;
change(join(project, "app/build.gradle.kts"), [["    buildTypes {\n", `    signingConfigs {
        create("quicksilver") {
            storeFile = file(System.getenv("QUICKSILVER_ANDROID_KEYSTORE") ?: "none")
            storePassword = System.getenv("QUICKSILVER_ANDROID_KEYSTORE_PASSWORD")
            keyAlias = System.getenv("QUICKSILVER_ANDROID_KEY") ?: "quicksilver"
            keyPassword = System.getenv("QUICKSILVER_ANDROID_KEYSTORE_PASSWORD")
        }
    }
    buildTypes {
`], ['        getByName("release") {\n', `        getByName("release") {\n            signingConfig = signingConfigs.getByName("${store ? "quicksilver" : "debug"}")\n`]]);

run("npm", ["run", "tauri", "--silent", "--", "android", "build", "--ci", "--apk", ...(asked.release ? ["--aab"] : ["--debug"]), "--target", ...targets, "--config", config, ...(asked.drive ? ["--features", "drive"] : [])]);
const out = join(dir, "target/android");
mkdirSync(out, { recursive: true });
for (const ending of ["apk", "aab"]) {
  const from = join(project, "app/build/outputs", ending === "apk" ? "apk" : "bundle");
  const built = existsSync(from) && readdirSync(from, { recursive: true }).find((file) => file.endsWith(`.${ending}`));
  if (!built) continue;
  copyFileSync(join(from, built), join(out, `Quicksilver.${ending}`));
  console.log(`${join(out, `Quicksilver.${ending}`)}  ${version}`);
}
