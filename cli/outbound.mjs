// What apps and model connections may reach besides the public internet: a file in the data folder, a line each, which the
// node and the runner read at every request. The kernel has the rule and knows what a line may say.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { forgesOf, kernel, OUTBOUND, Trouble } from "./install.mjs";

const wordsOf = (line) => line.split("#")[0].trim().split(/\s+/).filter(Boolean);
const linesOf = (file) => (existsSync(file) ? readFileSync(file, "utf8").split("\n") : []);

/** What the list of a data folder has: `[{ address, forge }]`, with no forge for what every one of them may reach. */
export const listed = (data) => linesOf(join(data, OUTBOUND)).map(wordsOf).filter((words) => words.length).map(([address, forge = ""]) => ({ address, forge }));

/** What the kernel finds wrong in the list of a data folder, or "". */
export function wrongIn(data, file = join(data, OUTBOUND)) {
  if (!existsSync(file)) return "";
  try { execFileSync(join(kernel().bin, "temper-blood"), ["outbound", "--allow", file], { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" }); return ""; } catch (error) {
    if (error.status === undefined || error.status === null) throw error;
    return error.stderr.trim().replace(/^temper-blood: (?:.*?: )?/gm, "");
  }
}

/** Take out every line of one forge, when it is deleted. */
export function dropForge(file, forge) {
  const lines = linesOf(file), rest = lines.filter((line) => wordsOf(line)[1] !== forge);
  if (rest.length === lines.length) return;
  writeFileSync(`${file}.new`, rest.join("\n"));
  renameSync(`${file}.new`, file);
}

/** Add an address or take one out, and leave the rest of the file, with what is written beside it, as it is. */
export async function change(install, what, address, forge = "") {
  const file = join(install.data, OUTBOUND);
  if (!existsSync(install.data)) throw new Trouble(`there is no Quicksilver in ${install.data}`);
  // One that is there no more may still have a line to take out.
  if (forge && what === "add" && install.running && !(await forgesOf(install)).some((one) => one.id === forge)) throw new Trouble(`there is no forge ${forge}. \`quicksilver forge token\` lists them`);
  const lines = linesOf(file);
  const same = (line) => { const [at, of = ""] = wordsOf(line); return at === address && of === forge; };
  const there = lines.some(same);
  if (what === "remove" && !there) throw new Trouble(`${address}${forge ? ` for ${forge}` : ""} is not listed. \`quicksilver outbound list\` shows what is`);
  if (what === "add" && there) return;
  const rest = what === "remove" ? lines.filter((line) => !same(line)) : [...lines.filter((line, i) => line || i < lines.length - 1), forge ? `${address} ${forge}` : address];
  const next = `${file}.new`;
  writeFileSync(next, `${rest.join("\n").replace(/\n+$/, "")}\n`.replace(/^\n$/, ""));
  const line = `${next}.line`;
  writeFileSync(line, `${address}${forge ? ` ${forge}` : ""}\n`);
  try {
    if (what === "add" && (/[\s#]/.test(address) || wrongIn(install.data, line))) throw new Trouble(`${address} is no address to list. One is an IP address, a range or a name, with a port or for any: 192.168.1.20:8123, 10.0.0.0/8, home.lan`);
    renameSync(next, file);
  } finally { rmSync(next, { force: true }); rmSync(line, { force: true }); }
}
