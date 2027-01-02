// What the processes of an install said: from the files under its data, or from the journal when a service runs it.
// Whatever is shown went through `clean`, since the first start writes the owner's link there.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Trouble, UNIT, userSystemd } from "./install.mjs";

/** A line without anything that lets somebody in: links, tokens and keys. */
export const clean = (line) => line
  .replace(/#(claim|join|device)=[\w.-]+/g, "#$1=…")
  .replace(/\b(Bearer\s+)\S+/gi, "$1…")
  .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, "…")
  .replace(/\b(sk|pk|ghp|gho|xox[a-z])[-_][\w-]{12,}/g, "$1-…")
  .replace(/\b[0-9a-f]{48,}\b/gi, "…");

const inJournal = (install) => install.logs === "inherit";
const journal = (install, name) => {
  const unit = install.unit ?? { name: UNIT, user: true };
  const pid = name && install.processes?.[name];
  // The start itself says its lines from its own pid; every other name is a process of its own.
  return [...(unit.user ? ["--user"] : []), "-u", unit.name, "--no-pager", "-o", "cat", ...(pid ? [`_PID=${pid}`] : [])];
};
const folder = (install) => join(install.data, "logs");

/** The names that there are logs of. */
export function logNames(install) {
  if (inJournal(install)) return Object.keys(install.processes ?? {});
  return existsSync(folder(install)) ? readdirSync(folder(install)).filter((f) => f.endsWith(".log")).map((f) => f.slice(0, -4)).sort() : [];
}

/** The last lines one process said, or all of them together from the journal. `fresh` leaves out what a start before said. */
export function lastLines(install, name, { count = 200, fresh = false } = {}) {
  if (inJournal(install)) {
    const since = fresh && install.started ? ["--since", `@${Math.floor(Date.parse(install.started) / 1000) - 15}`] : [];
    try { return execFileSync("journalctl", [...journal(install, name), "-n", String(count), ...since], { env: userSystemd(), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 28 }).split("\n").filter(Boolean).map(clean); } catch { return []; }
  }
  const file = join(folder(install), `${name}.log`);
  if (!existsSync(file)) return [];
  const all = readFileSync(file);
  return all.subarray(fresh ? Math.min(install.logFrom?.[name] ?? 0, all.length) : 0).toString("utf8").split("\n").filter(Boolean).slice(-count).map(clean);
}

/** Not trouble: a person being told that they may not read something, and what systemd says of a stop and a start. */
const ORDINARY = /"code":"not_allowed"|^(Started|Starting|Stopped|Stopping) \S+\.service\b/;
const TROUBLE = /\b(error|failed|fails|refused|panic|panicked|cannot|could not|did not|was not|not offered|not ready|stopped)\b/i;
export const troubles = (lines) => lines.filter((line) => TROUBLE.test(line) && !ORDINARY.test(line));

/** Print the logs, and go on with what is said if they are followed. */
export async function showLogs(install, name, { count, follow, say }) {
  const names = logNames(install);
  if (name && !names.includes(name)) throw new Trouble(names.length ? `there is no log called ${name}. There are: ${names.join(", ")}`
    : inJournal(install) ? `the Quicksilver of ${install.data} did not note which process is which. \`quicksilver server logs\` shows all of them` : `there are no logs of ${install.data}`);
  if (follow) {
    const [command, args] = inJournal(install) ? ["journalctl", [...journal(install, name), "-n", String(count), "-f"]]
      : ["tail", ["-n", String(count), "-F", ...(name ? [name] : names).map((one) => join(folder(install), `${one}.log`))]];
    const child = spawn(command, args, { env: userSystemd(), stdio: ["ignore", "pipe", "inherit"] });
    const stop = () => child.kill();
    for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, stop);
    for await (const line of createInterface({ input: child.stdout })) say(clean(line));
    return;
  }
  if (inJournal(install) || name) { for (const line of lastLines(install, name, { count })) say(line); return; }
  for (const one of names) for (const line of lastLines(install, one, { count })) say(`${one.padEnd(8)} ${line}`);
}
