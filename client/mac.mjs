// The Mac that the app is built on for Apple's systems: this one, or one that ssh reaches, named in QUICKSILVER_MAC.
// There the client is copied to ~/Library/Caches/quicksilver-client, where what it builds stays for the next time.
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
export const far = process.env.QUICKSILVER_MAC;
export const quoted = (word) => `'${String(word).replaceAll("'", "'\\''")}'`;
// A shell that ssh starts has none of what mise and Homebrew put in the way of a person's.
export const PATHS = 'export PATH="$HOME/.local/share/mise/shims:/opt/homebrew/bin:$PATH"';

/** Run lines of bash on the Mac, and answer with what they printed. */
export function mac(lines, { quiet = false } = {}) {
  const [name, words] = far ? ["ssh", ["-o", "BatchMode=yes", far, "bash", "-s"]] : ["bash", ["-s"]];
  const done = spawnSync(name, words, { input: `set -eo pipefail\n${PATHS}\n{\n${lines}\n} </dev/null\n`, encoding: "utf8", maxBuffer: 1 << 28 });
  if (done.status !== 0 && !quiet) throw new Error(`${lines}\n${done.stdout.slice(-3000)}\n${done.stderr.slice(-3000)}`);
  return done.stdout.trim();
}

/** The folder of the client on the Mac, as it is here, with its packages, icons and own screen. */
export function client() {
  if (!far && process.platform !== "darwin") throw new Error("This needs a Mac: run it on one, or name one that ssh reaches in QUICKSILVER_MAC.");
  let dir = join(root, "client");
  if (far) {
    const there = mac('mkdir -p "$HOME/Library/Caches/quicksilver-client/shell"; cd "$HOME/Library/Caches/quicksilver-client"; pwd');
    const copy = (from, to, ...more) => { const done = spawnSync("rsync", ["-a", "--delete", ...more, from, `${far}:${to}`], { encoding: "utf8" }); if (done.status !== 0) throw new Error(done.stderr); };
    copy(`${dir}/`, `${there}/client/`, ...["gen", "icons", "target", "node_modules", "permissions", "ui"].flatMap((name) => ["--exclude", `/${name}`]));
    copy(join(root, "shell/"), `${there}/shell/`);
    dir = `${there}/client`;
  }
  mac(`cd ${quoted(dir)}; npm ci --silent; npm run icons --silent >/dev/null; QUICKSILVER_APP_SERVER=${quoted(process.env.QUICKSILVER_APP_SERVER ?? "")} npm run ui --silent`);
  return dir;
}

/**
 * The Xcode project of the app, which is made anew each time, so it is what the configuration says. Its icon is `icon-ios.svg`, without the
 * transparency that Tauri's pictures always have room for: Apple takes none, and `sips` drops it only by way of a JPEG.
 */
export const xcode = (dir, config) => `cd ${quoted(dir)}; rm -rf gen/apple
npm run tauri --silent -- ios init --ci --config ${quoted(JSON.stringify(config))} >/dev/null
for icon in icons/iphone/ios/*.png; do
  sips -s format jpeg -s formatOptions 100 "$icon" --out icons/iphone/flat.jpg >/dev/null
  sips -s format png icons/iphone/flat.jpg --out "gen/apple/Assets.xcassets/AppIcon.appiconset/$(basename "$icon")" >/dev/null
done`;
