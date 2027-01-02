// A copy of an install's data that belongs together, taken while it runs or not.
//
// The node keeps one SQLite file for each app, in a folder for each forge, and one that lists them, and a single move may touch several. So the
// copy first takes SQLite's shared lock on every file, which leaves all of them as they are at one instant, and only
// then copies. The node waits up to five seconds for a file that somebody else reads, so what people do meanwhile
// is late by as long as the copying takes, and nothing is refused.
import { constants, cpSync, copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Trouble } from "./install.mjs";

const REGISTRY = "_registry.db";
/** What a start makes anew, or what is only good for the process that wrote it. */
const LEFT = (name) => ["sql", "shell", "logs", "running.json", "stopped.json"].includes(name) || /\.(token|new)$/.test(name);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** The databases in a folder and the folders in it, by their paths there. */
export const databases = (dir) => readdirSync(dir, { recursive: true }).filter((name) => name.endsWith(".db"));

/** Every database of a folder open and held as it is, the list of apps first, since no app is made without it. */
function hold(dir, readOnly) {
  const held = [];
  const take = (name) => {
    const db = new DatabaseSync(join(dir, name), { readOnly, timeout: 800 });
    held.push({ name, db });
    db.exec("BEGIN");
    db.prepare("SELECT count(*) FROM sqlite_master").get();
  };
  try {
    if (existsSync(join(dir, REGISTRY))) take(REGISTRY);
    for (const name of databases(dir).filter((f) => f !== REGISTRY)) take(name);
    return held;
  } catch (error) {
    letGo(held);
    throw error;
  }
}
const letGo = (held) => { for (const { db } of held) try { db.close(); } catch { /* it was not open */ } };

/** Copy an install's data into `to`, which is not there yet or is empty. Answers with `{ files, bytes, heldMs }`. */
export async function backup(install, to) {
  to = resolve(to);
  const dir = join(install.data, "sql");
  if (!existsSync(dir)) throw new Trouble(`${install.data} has no records to copy`);
  if (`${to}${sep}`.startsWith(`${install.data}${sep}`)) throw new Trouble("a copy cannot be kept inside the data it is a copy of");
  if (existsSync(to) && readdirSync(to).length > 0) throw new Trouble(`${to} is not empty. Name a folder that is not there yet`);
  mkdirSync(join(to, "sql"), { recursive: true, mode: 0o700 });
  try {
    let held;
    // Something the node writes at this very moment is waited for by letting go of everything and asking again.
    for (let tries = 0; !held; tries++) {
      try { held = hold(dir, install.running); } catch (error) {
        if (error.errcode !== 5 || tries > 20) throw new Trouble(`the records could not be read: ${error.message}`);
        await sleep(50 + Math.random() * 200);
      }
    }
    const from = Date.now();
    try {
      // A clone of the file where the disk has them, which takes no time however large it is.
      for (const { name } of held) {
        mkdirSync(dirname(join(to, "sql", name)), { recursive: true });
        copyFileSync(join(dir, name), join(to, "sql", name), constants.COPYFILE_FICLONE);
      }
    } finally { letGo(held); }
    const heldMs = Date.now() - from;
    let bytes = 0;
    for (const { name } of held) {
      const db = new DatabaseSync(join(to, "sql", name));
      try {
        const said = Object.values(db.prepare("PRAGMA quick_check(1)").get())[0];
        if (said !== "ok") throw new Trouble(`the copy of ${name} is damaged: ${said}`);
        bytes += Object.values(db.prepare("PRAGMA page_count").get())[0] * Object.values(db.prepare("PRAGMA page_size").get())[0];
      } finally { db.close(); }
    }
    for (const name of readdirSync(install.data).filter((n) => !LEFT(n))) cpSync(join(install.data, name), join(to, name), { recursive: true, filter: (path) => !LEFT(basename(path)) });
    return { to, files: held.length, bytes, heldMs };
  } catch (error) {
    rmSync(join(to, "sql"), { recursive: true, force: true });
    throw error;
  }
}
