// Putting Molten on a machine for good: the `molten` command on the PATH, and the systemd user unit that runs
// `molten start` in this checkout. It writes two files and starts nothing.
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { root, Trouble, UNIT, which } from "./install.mjs";

/** The unit as this checkout and this user have it. */
export function unitText(home = homedir()) {
  let unit = readFileSync(join(root, "deploy/molten.service"), "utf8").replaceAll("%h/molten", root);
  const path = /^Environment=PATH=(.*)$/m.exec(unit)[1];
  // systemd knows nothing of the shell's PATH, so the Node that runs this is added where the unit would find none.
  if (!which("node", path.replaceAll("%h", home))) unit = unit.replace(`Environment=PATH=${path}`, `Environment=PATH=${dirname(process.execPath)}:${path}`);
  return unit;
}

/** Link the command, answering with where. A `molten` that is something else is left alone. */
export function linkCommand(home = homedir()) {
  const link = join(home, ".local/bin/molten");
  const target = join(root, "bin/molten");
  const there = lstatSync(link, { throwIfNoEntry: false });
  if (there) {
    if (!there.isSymbolicLink() || !/\/bin\/molten$/.test(readlinkSync(link))) throw new Trouble(`${link} is something else. Move it away, or put ${target} on your PATH yourself`);
    if (readlinkSync(link) === target) return link;
    unlinkSync(link);
  }
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(target, link);
  chmodSync(target, 0o755);
  return link;
}

/** Write the unit, answering with where. One that says something else is only replaced with `force`. */
export function writeUnit({ home = homedir(), force = false } = {}) {
  const file = join(home, ".config/systemd/user", `${UNIT}.service`);
  const text = unitText(home);
  if (existsSync(file) && readFileSync(file, "utf8") !== text && !force) throw new Trouble(`${file} is there and says something else. Compare it with \`molten service --print\`, and replace it with \`molten service --force\``);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}
