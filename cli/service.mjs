// Putting Quicksilver on a machine for good: the `quicksilver` command where a PATH finds it, and what makes the system
// run `quicksilver serve` as a service of this user: a systemd unit on Linux, a launchd agent on macOS. It writes files
// and starts nothing.
//
// For a released binary the command is the binary itself, copied there. For a checkout it is a link to
// `bin/quicksilver`, and the service runs in the checkout, and first gets what the code that is there needs.
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { defaultData, release, root, short, Trouble, UNIT, which } from "./install.mjs";

const mac = process.platform === "darwin";
const LABEL = "software.quicksilver.server";
const commandAt = (home = homedir()) => join(home, ".local/bin/quicksilver");

/** The systemd unit, or on macOS the launchd agent, as this Quicksilver and this user have it. */
export function unitText(home = homedir()) {
  if (mac) return agentText(home);
  let unit = readFileSync(join(root, "deploy/quicksilver.service"), "utf8");
  if (release) return unit.replaceAll("%h/.local/bin/quicksilver serve", `${commandAt(home)} serve`);
  // A checkout may be behind what it names: its packages, and a kernel, which takes a minute or so to build.
  unit = unit.replace(/^ExecStart=.*$/m, `WorkingDirectory=${root}\nExecStartPre=${root}/bin/quicksilver setup\nTimeoutStartSec=20min\nExecStart=${root}/bin/quicksilver serve`);
  const path = /^Environment=PATH=(.*)$/m.exec(unit)[1];
  // systemd knows nothing of the shell's PATH, so the Node that runs this is added where the unit would find none.
  if (!which("node", path.replaceAll("%h", home))) unit = unit.replace(`Environment=PATH=${path}`, `Environment=PATH=${dirname(process.execPath)}:${path}`);
  return unit;
}

function agentText(home) {
  const xml = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
  // launchd has no place beside the file for what differs here, so what is set now is written into it.
  const env = { PATH: process.env.PATH ?? "/usr/bin:/bin", QUICKSILVER_DATA: defaultData(), ...Object.fromEntries(Object.entries(process.env).filter(([name]) => /^QUICKSILVER_(DATA|PORT|LISTEN|URL|MCP_URL)$/.test(name))) };
  const args = [...(release ? [commandAt(home)] : [process.execPath, join(root, "bin/quicksilver")]), "serve"];
  const log = xml(join(home, "Library/Logs/quicksilver.log"));
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${LABEL}</string>
<key>ProgramArguments</key><array>${args.map((one) => `<string>${xml(one)}</string>`).join("")}</array>
<key>EnvironmentVariables</key><dict>
${Object.entries(env).map(([name, value]) => `<key>${name}</key><string>${xml(value)}</string>`).join("\n")}
</dict>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
<key>Umask</key><integer>63</integer>
<key>StandardOutPath</key><string>${log}</string>
<key>StandardErrorPath</key><string>${log}</string>
</dict></plist>
`;
}

/** `qs` beside the command, which is short for it. Answers whether it is there: another program of that name is left alone. */
function linkShort(file) {
  const link = join(dirname(file), "qs");
  if (!lstatSync(link, { throwIfNoEntry: false })) symlinkSync("quicksilver", link);
  return lstatSync(link).isSymbolicLink() && resolve(dirname(link), readlinkSync(link)) === file;
}

/** Link a checkout's command, answering with where. A `quicksilver` that is something else is left alone. */
export function linkCommand(home = homedir()) {
  const link = commandAt(home);
  const target = join(root, "bin/quicksilver");
  const there = lstatSync(link, { throwIfNoEntry: false });
  if (there) {
    if (!there.isSymbolicLink() || !/\/bin\/quicksilver$/.test(readlinkSync(link))) throw new Trouble(`${link} is something else. Move it away, or put ${target} on your PATH yourself`);
    if (readlinkSync(link) === target) { linkShort(link); return link; }
    unlinkSync(link);
  }
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(target, link);
  chmodSync(target, 0o755);
  linkShort(link);
  return link;
}

const numbers = (version) => version.split(/[.-]/).slice(0, 3).map(Number);
/** Whether one version comes after another. What stands behind the three numbers does not count. */
export const newer = (one, other) => { const [a, b] = [numbers(one), numbers(other)]; const at = a.findIndex((n, i) => n !== b[i]); return at >= 0 && a[at] > b[at]; };

/** Put this binary where a PATH finds it, answering with where. A newer one that is there stays, and so does a checkout's link. */
export function installSelf({ to = dirname(commandAt()), say = () => {} } = {}) {
  const file = join(resolve(to), "quicksilver");
  const done = () => {
    if (linkShort(file)) say(`${short(join(dirname(file), "qs"))} is short for it.`);
    // Another folder was asked for, as for a version that is only tried: how to call it is all there is to say.
    if (resolve(to) !== dirname(commandAt())) say(`Call it as ${short(file)}.`);
    else if (which("quicksilver") !== file) say(`${short(resolve(to))} is not on your PATH${which("quicksilver") ? ` before ${short(dirname(which("quicksilver")))}` : ""}. Call it as ${short(file)}, or add it:  export PATH="${resolve(to).replace(homedir(), "$HOME")}:$PATH"`);
    return file;
  };
  if (resolve(process.execPath) === file) { say(`quicksilver ${release.version} is at ${short(file)}, which is this very file.`); return done(); }
  const there = lstatSync(file, { throwIfNoEntry: false });
  if (there) {
    if (there.isDirectory()) throw new Trouble(`${file} is a folder`);
    let is = null;
    try { is = execFileSync(file, ["version", "--short"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { /* it is something else, or broken */ }
    if (is === "source") { say(`${short(file)} runs a checkout of Quicksilver, and stays as it is.`); return done(); }
    if (is === null && !/quicksilver/.test(there.isSymbolicLink() ? readlinkSync(file) : file)) throw new Trouble(`${file} is something else. Move it away, or name another folder with --to`);
    if (is && newer(is, release.version)) { say(`${short(file)} is version ${is}, which is newer than this one (${release.version}), and stays.`); return done(); }
  }
  mkdirSync(dirname(file), { recursive: true });
  // Beside it and then in its place, since a file that runs cannot be written over.
  copyFileSync(process.execPath, `${file}.new`);
  chmodSync(`${file}.new`, 0o755);
  renameSync(`${file}.new`, file);
  say(`quicksilver ${release.version} is at ${short(file)}.`);
  return done();
}

/** Write the service, answering with where. One that says something else is only replaced with `force`. */
export function writeUnit({ home = homedir(), force = false } = {}) {
  const file = mac ? join(home, "Library/LaunchAgents", `${LABEL}.plist`) : join(home, ".config/systemd/user", `${UNIT}.service`);
  const text = unitText(home);
  if (existsSync(file) && readFileSync(file, "utf8") !== text && !force) throw new Trouble(`${file} is there and says something else. Compare it with \`quicksilver service --print\`, and replace it with \`quicksilver service --force\``);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

/** What is left to do after `writeUnit`, as lines to show. */
export const next = (unit) => (mac ? [
  "What differs on this machine (QUICKSILVER_URL, QUICKSILVER_PORT, QUICKSILVER_LISTEN) is in that file: set it there. Then:",
  `  launchctl bootstrap gui/${process.getuid()} ${short(unit)}`,
  "and once it runs, `quicksilver status` and `quicksilver owner-link`.",
] : [
  `What differs on this machine (the address, the port, where the data is) goes into ${short(unit)}.d/local.conf. Then:`,
  "  systemctl --user daemon-reload && systemctl --user enable --now quicksilver",
  "and once it runs, `quicksilver status` and `quicksilver owner-link`.",
]);
