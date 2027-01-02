// Start this checkout's code on a copy of an install's data, and see what the node and the steward say to it: whether
// Quicksilver's own automaton and every forge's copies of the catalog's apps take their next versions with the records
// that are really there. The install itself goes on and is not touched.
//
// Nothing the copy does reaches anybody. Its runner has no model behind it and not the key that opens people's own
// ones, no tender starts what is due, what its apps call outside is led to a closed port, and nobody is told by
// webhook.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { inUse, startStack } from "../scripts/dev.mjs";
import { SYSTEM, SYSTEM_TENANT } from "../system/address.mjs";
import { backup, databases } from "./backup.mjs";
import { root, Trouble } from "./install.mjs";
import { lastLines, troubles } from "./logs.mjs";
import { reason as ASKS_NONE } from "./rehearsal-harness.mjs";

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
/** A port nothing listens on: it is reserved, and nobody serves it on a machine of today. */
const NOWHERE = "http://127.0.0.1:9";

export async function sparePorts(from = 18100) {
  for (let port = from; port < from + 400; port += 4) {
    if (!(await Promise.all([0, 1, 2, 3].map((n) => inUse(port + n, "127.0.0.1")))).includes(true)) return port;
  }
  throw new Trouble("no four free ports in a row were found. Name the first of some with --port");
}

/** Take out of a copy what it would tell the outside, and answer with the names of what its apps call there. */
function sealed(data) {
  const sql = join(data, "sql");
  const egresses = new Set();
  const named = (source) => { for (const [, name] of source.matchAll(/@temper\.egress\(\s*name:\s*"([^"]+)"/g)) egresses.add(name); };
  for (const file of databases(sql)) {
    const db = new DatabaseSync(join(sql, file));
    try {
      const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name));
      for (const table of ["__webhooks", "__notices"]) if (tables.has(table)) db.exec(`DELETE FROM "${table}"`);
      // What model connections are paid with, which no copy spends.
      if (tables.has("__vault")) db.exec("DELETE FROM \"__vault\" WHERE \"handle\" LIKE 'connection\\_%' ESCAPE '\\'");
      if (tables.has("__versions")) for (const { source } of db.prepare('SELECT source FROM "__versions"').all()) named(source);
    } finally { db.close(); }
  }
  for (const dir of readdirSync(join(root, "templates"), { withFileTypes: true }).filter((d) => d.isDirectory())) {
    for (const file of readdirSync(join(root, "templates", dir.name)).filter((f) => f.endsWith(".blood"))) named(readFileSync(join(root, "templates", dir.name, file), "utf8"));
  }
  return [...egresses];
}

/**
 * Rehearse, and answer with `{ ok, moved, trouble, copied }`: which apps got another version (`{ app, from, to }`,
 * the app as `<forge>/<name>`) and every line that says something did not go. `keep` leaves the copy where it is and says where.
 */
export async function rehearse(install, { port, keep = false, say = () => {}, quietMs = 4000, longestMs = 180_000 } = {}) {
  port = port ? Number(port) : await sparePorts();
  const dir = mkdtempSync(join(tmpdir(), "quicksilver-rehearsal-"));
  const data = join(dir, "data");
  const trouble = [];
  let stack;
  const stopped = new AbortController();
  const interrupt = () => stopped.abort();
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, interrupt);
  const logs = process.env.QUICKSILVER_LOGS;
  delete process.env.QUICKSILVER_LOGS; // what the copy says is read from its files
  try {
    const copied = await backup(install, data);
    say(`copied ${copied.files} databases of ${install.data}`);
    const nodeFlags = sealed(data).flatMap((name) => ["--egress-override", `${name}=${NOWHERE}`]);
    const before = versionsIn(data);
    say(`starting this code on 127.0.0.1:${port} to ${port + 3}`);
    try {
      stack = await startStack({ dataDir: data, port, listen: "127.0.0.1", harness: fileURLToPath(new URL("rehearsal-harness.mjs", import.meta.url)), tender: false, nodeFlags, onEnd: (name, code) => { trouble.push(`${name} stopped by itself (${code})`); stopped.abort(); } });
    } catch (error) {
      trouble.push(error.message);
    }
    let after = new Map();
    const read = () => { for (const name of ["node", "gateway", "steward", "runner"]) trouble.push(...troubles(lastLines({ data }, name)).filter((line) => !line.includes(ASKS_NONE)).map((line) => (line.startsWith(`${name}:`) ? line : `${name}: ${line}`))); };
    if (!stack) read();
    else {
      // The steward goes through every forge's copies, one after another, and says nothing when it is through. It is
      // when no log has moved for a while.
      let was = "", since = Date.now();
      const end = Date.now() + longestMs;
      while (!stopped.signal.aborted) {
        const now = JSON.stringify(["steward", "node"].map((name) => lastLines({ data }, name)));
        if (now !== was) { was = now; since = Date.now(); }
        if (Date.now() - since > quietMs) break;
        if (Date.now() > end) { trouble.push(`the steward was not through after ${longestMs / 1000} seconds`); break; }
        await sleep(200);
      }
      read(); // before the stop, which each of them has something to say about
      await stack.stop();
      stack = null;
      trouble.push(...refusedIn(data));
      after = versionsIn(data); // from the records: the node lists a forge's private apps for nobody outside it
    }
    const moved = [...after].filter(([app, to]) => before.get(app) !== to).map(([app, to]) => ({ app, from: before.get(app) ?? null, to }));
    if (stopped.signal.aborted && !trouble.length) trouble.push("the rehearsal was stopped before it was over");
    return { ok: trouble.length === 0, moved, trouble, copied, ...(keep ? { data } : {}) };
  } finally {
    await stack?.stop();
    if (logs !== undefined) process.env.QUICKSILVER_LOGS = logs;
    for (const signal of ["SIGINT", "SIGTERM"]) process.removeListener(signal, interrupt);
    if (!keep) rmSync(dir, { recursive: true, force: true });
  }
}

/** An app of a node, as people are told of it. */
const called = ({ tenant, name }) => `${tenant}/${name}`;

/** What was refused of what is Quicksilver's own, which the start says and no log of the copy has. */
function refusedIn(data) {
  const db = new DatabaseSync(join(data, "sql", SYSTEM_TENANT, `${SYSTEM}.db`), { readOnly: true });
  try { return db.prepare('SELECT "behind" FROM "Install"').all().flatMap(({ behind }) => Object.entries(JSON.parse(behind))).filter(([app]) => app.startsWith(`${SYSTEM_TENANT}/`)).map(([app, { why }]) => `${app} was refused its next version: ${why}`); } finally { db.close(); }
}

/** The version each app in a copy was at. */
function versionsIn(data) {
  const db = new DatabaseSync(join(data, "sql/_registry.db"), { readOnly: true });
  try { return new Map(db.prepare('SELECT "tenant", "name", "version" FROM "__temper_automatons" WHERE "deleted" = 0').all().map((a) => [called(a), a.version])); } finally { db.close(); }
}
