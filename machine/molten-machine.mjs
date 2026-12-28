#!/usr/bin/env node
// molten-machine: attaches this computer to a Molten forge, so that its people and their agent can run commands
// and read and write files in the folders you name.
//
//   node molten-machine.mjs join <address> <code> [--folder <path>]... [--name <name>]
//   node molten-machine.mjs run            every machine that was joined from here before
//   node molten-machine.mjs list           what was joined from here
//   node molten-machine.mjs forget <id>    forget one of them
//
// The address and the code come from the Machines app of the forge ("Attach a machine"). The code is a key: keep
// it as you would a password. It is kept in ~/.config/molten-machine (or $MOLTEN_MACHINE_HOME), in a file that
// only you read, so `run` needs nothing more.
//
// What it does: it dials out to Molten and never listens. It says what this computer is, offers each folder as a
// workspace, and waits for an admin of the forge to admit it. Then it takes up jobs: a shell command in a
// workspace's folder, a text file read, a text file written. It sends back the end of what a command wrote and
// how it ended.
//
// What a command can reach: EVERYTHING THIS USER CAN. A command runs in a shell as the user who started this
// program, with their files, keys and network. A workspace's folder is where a command starts, not a fence. Reading
// and writing files by path is held to the workspace's folder. Start it as a user, or in a container, that has
// only what you would hand over.
//
// One file, no packages, Node 20 or newer.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { constants, homedir, hostname, release, userInfo } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

export const VERSION = "0.1";
/** How much of a command's output, or of a file, goes back: the automaton keeps records small. */
const KEEP_BYTES = 8000;
/** The moves a machine's key is for. The Machines page asks for a key that is held to these. */
export const MOVES = ["Host.join", "Host.beat", "Host.leave", "Workspace.offer", "Workspace.again", "Workspace.close", "Job.take", "Job.tail", "Job.finish", "Job.fault"];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const home = () => process.env.MOLTEN_MACHINE_HOME ?? join(homedir(), ".config", "molten-machine");
const stamp = () => new Date().toTimeString().slice(0, 8);

/** What the Machines page hands over: which app, which machine, and the key. */
export function readCode(code) {
  const [kind, body] = String(code).trim().split(".");
  try {
    if (kind !== "mm1") throw new Error("another kind of code");
    const said = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (typeof said.app !== "string" || typeof said.host !== "string" || typeof said.key !== "string") throw new Error("not whole");
    return { app: said.app, host: said.host, key: said.key };
  } catch {
    throw new Error("This is not a code from the Machines app. Copy the whole command from its page.");
  }
}
export const writeCode = ({ app, host, key }) => `mm1.${Buffer.from(JSON.stringify({ app, host, key })).toString("base64url")}`;

/**
 * A text without what a terminal would act on: colours, cursor moves, window titles. A log is not a terminal, and
 * what stays is what a person would have read. A line that was drawn over itself (`\r`) keeps its last drawing.
 */
export function plain(text) {
  return text
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, "")
    .replace(/\u001b\[[0-?]*[ -\/]*[@-~]/g, "")
    .replace(/\u001b[@-Z\\-_]/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/[^\n]*\r(?=[^\n])/g, "")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
}

/** The end of a text, in at most so many bytes of UTF-8, and whether something was left off. */
export function endOf(text, bytes = KEEP_BYTES) {
  const all = Buffer.from(text.replaceAll("\u0000", ""), "utf8");
  if (all.length <= bytes) return { text: all.toString("utf8"), cut: false };
  let from = all.length - bytes;
  while (from < all.length && (all[from] & 0xc0) === 0x80) from++;
  return { text: all.subarray(from).toString("utf8"), cut: true };
}
/** The start of a file, likewise. */
function startOf(buffer, bytes = KEEP_BYTES) {
  if (buffer.length <= bytes) return { text: buffer.toString("utf8"), cut: false };
  let to = bytes;
  while (to > 0 && (buffer[to] & 0xc0) === 0x80) to--;
  return { text: buffer.subarray(0, to).toString("utf8"), cut: true };
}

/** Where a path of a workspace is on this computer, or a refusal if it is outside the workspace's folder. */
export function within(folder, path) {
  const root = realpathSync(folder);
  const full = isAbsolute(path) ? resolve(path) : resolve(root, path);
  // The nearest part of the path that is there says where links lead.
  let there = full;
  while (!existsSync(there)) there = dirname(there);
  const real = join(realpathSync(there), full.slice(there.length));
  if (real !== root && !real.startsWith(root + sep)) throw new Error("That path is outside the workspace's folder.");
  return real;
}

const system = () => ({ linux: "Linux", darwin: "macOS", win32: "Windows" }[process.platform] ?? process.platform);
const about = (name) => ({ name: name ?? hostname(), os: `${system()} ${release()} (${process.arch})`, user: userInfo().username, version: VERSION });

class Ended extends Error {}

/**
 * One attached machine at work until `stop()`. `config` is `{ url, app, host, key, folders: [{ path, title }],
 * name?, timeout? }`. `log` hears what happens, a line at a time.
 */
export function startMachine(config, { log = (line) => console.log(`${stamp()} ${line}`), joined = () => {}, removed = () => {} } = {}) {
  const base = `${config.url.replace(/\/+$/, "")}/api/automatons/${config.app}`;
  const stopping = new AbortController();
  const running = new Map(); // job id -> { child, stopped }
  const workspaces = new Map(); // workspace id -> folder
  let status = null;
  let ended = null;
  const done = new Promise((r) => { ended = r; });

  async function call(method, path, body) {
    const headers = { Authorization: `Bearer ${config.key}` };
    if (method === "POST") Object.assign(headers, { "Content-Type": "application/json", "Idempotency-Key": randomBytes(12).toString("hex") });
    const answer = await fetch(`${base}/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: method === "GET" ? stopping.signal : undefined });
    const said = await answer.json().catch(() => null);
    // The key was taken back, or it ran out: nothing more can be done with it.
    if (answer.status === 401) throw new Ended(said?.code === "delegation_ended" ? "The key of this machine was taken back." : "Molten does not take this machine's key any more. Attach it again from the Machines app.");
    return { status: answer.status, ok: answer.ok, body: said, why: said?.why ?? said?.error ?? `Molten answered ${answer.status}` };
  }
  const move = (record, id, name, input = {}) => call("POST", `tdata/${record}('${encodeURIComponent(id)}')/App.${name}`, input);

  async function every(record) {
    const all = [];
    let page = `${record}?$top=500`;
    while (page) {
      const said = await call("GET", `tdata/${page}`);
      if (!said.ok) throw new Error(said.why);
      all.push(...said.body.rows);
      page = said.body.next ? `${record}${said.body.next}&$top=500` : null;
    }
    return all;
  }

  /** Every record of a type now, and then each change, for as long as the machine runs. */
  async function follow(record, each) {
    let after = null;
    let wait = 500;
    while (!stopping.signal.aborted) {
      try {
        if (after === null) {
          const start = await call("GET", `tdata/$events?set=${record}&timeout_ms=0`);
          if (!start.ok) throw new Error(start.why);
          await each(await every(record));
          after = start.body.after;
        }
        const asked = Date.now();
        const said = await call("GET", `tdata/$events?set=${record}&after=${after}`);
        if (!said.ok) throw new Error(said.why);
        after = said.body.after;
        await each(said.body.rows);
        if (said.body.rows.length === 0 && Date.now() - asked < 1000) await sleep(1000);
        wait = 500;
      } catch (error) {
        if (stopping.signal.aborted) return;
        if (error instanceof Ended) return finish(error.message);
        log(`${config.title}: could not read ${record} (${error.message}). Trying again.`);
        after = null;
        await sleep(wait);
        wait = Math.min(wait * 2, 30_000);
      }
    }
  }

  // ---- Saying what this computer is, and which folders it offers

  const workspaceId = (path) => createHash("sha256").update(`${config.host}\n${path}`).digest("hex").slice(0, 32);

  async function join() {
    for (let wait = 1000; !stopping.signal.aborted; wait = Math.min(wait * 2, 60_000)) {
      const said = await call("POST", `tdata/Host('${config.host}')/App.join`, about(config.name)).catch((error) => {
        if (error instanceof Ended) throw error;
        // Nothing answered there at all: say where, since a mistyped address is the usual reason.
        return { ok: false, why: error.message === "fetch failed" ? `nothing answers at ${config.url}` : error.message };
      });
      if (said.ok) return said.body.fields;
      // A machine that was removed from the forge while this program was not running is not tried for ever.
      if (said.status < 500 && /was removed/.test(said.why ?? "")) { removed(config); throw new Ended("This machine was removed from the forge. Attach it again from the Machines app."); }
      log(`${config.title}: could not join (${said.why}). Trying again in ${Math.round(wait / 1000)} s.`);
      await sleep(wait);
    }
    return null;
  }

  async function offerFolders() {
    const have = new Map((await every("Workspace")).filter((w) => w.fields.host === config.host).map((w) => [w.id, w]));
    for (const folder of config.folders) {
      const id = workspaceId(folder.path);
      const was = have.get(id);
      have.delete(id);
      const said = !was ? await move("Workspace", id, "offer", { host: config.host, title: folder.title, path: folder.path })
        : was.fields.status === "Closed" ? await move("Workspace", id, "again") : { ok: true };
      if (said.ok) workspaces.set(id, folder.path);
      else log(`${config.title}: ${folder.path} was not offered (${said.why}).`);
    }
    // A folder this program was not started with this time is no longer offered.
    for (const [id, was] of have) if (was.fields.status === "Open") await move("Workspace", id, "close");
  }

  // ---- Jobs

  function end(job) {
    const child = job.child;
    try { process.kill(process.platform === "win32" ? child.pid : -child.pid, "SIGTERM"); } catch { /* gone already */ }
    setTimeout(() => { try { process.kill(process.platform === "win32" ? child.pid : -child.pid, "SIGKILL"); } catch { /* gone */ } }, 3000).unref();
  }

  function exec(id, folder, command) {
    return new Promise((over) => {
      // Nobody sits at a terminal here, and most programs that are told so leave colours and progress bars out.
      const env = { ...process.env, NO_COLOR: "1", TERM: "dumb" };
      delete env.FORCE_COLOR;
      const child = spawn(command, { cwd: folder, env, shell: true, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
      const job = { child, late: false, halted: false };
      running.set(id, job);
      let all = "";
      let cut = false;
      let said = "";
      let saidAt = Date.now();
      let tails = 0;
      const take = (decoder) => (chunk) => {
        const kept = endOf(all + decoder.decode(chunk, { stream: true }), KEEP_BYTES * 2);
        all = kept.text;
        cut ||= kept.cut;
      };
      child.stdout.on("data", take(new TextDecoder()));
      child.stderr.on("data", take(new TextDecoder()));
      const now = () => { const kept = endOf(plain(all)); return { output: kept.text, cut: cut || kept.cut }; };
      // What it has written so far, every two seconds while that changes, and every thirty to say it still runs.
      const telling = setInterval(async () => {
        const shown = now();
        const quiet = Date.now() - saidAt;
        if (tails >= 380 || (shown.output === said && quiet < 30_000)) return;
        said = shown.output;
        saidAt = Date.now();
        tails++;
        await move("Job", id, "tail", shown).catch(() => {});
      }, 2000);
      const limit = setTimeout(() => { job.late = true; end(job); }, (config.timeout ?? 600) * 1000);
      child.once("error", (error) => { all += `\n${error.message}`; });
      child.once("close", (code, signal) => {
        clearInterval(telling);
        clearTimeout(limit);
        running.delete(id);
        if (job.late) all += `\n[ended by molten-machine after ${config.timeout ?? 600} seconds]`;
        over({ exit: code ?? 128 + (constants.signals[signal] ?? 0), halted: job.halted, ...now() });
      });
    });
  }

  async function work(row) {
    const { workspace, kind, what, text } = row.fields;
    const folder = workspaces.get(workspace);
    const took = await move("Job", row.id, "take");
    // Somebody took it back, or it ran out of time, between the reading and the taking.
    if (!took.ok) return;
    try {
      if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new Error("The workspace's folder is not there on the machine.");
      if (kind === "Exec") {
        log(`${config.title}: runs in ${folder}: ${what}`);
        const { halted, ...ran } = await exec(row.id, folder, what);
        log(`${config.title}: ended with ${ran.exit}: ${what}`);
        // What this program ended because it was stopped itself did not end by its own doing, and says so. What it
        // wrote until then is kept.
        if (halted) {
          await move("Job", row.id, "tail", { output: ran.output, cut: ran.cut }).catch(() => {});
          await move("Job", row.id, "fault", { why: halted });
        } else await move("Job", row.id, "finish", ran);
      } else if (kind === "Read") {
        const file = within(folder, what);
        if (existsSync(file) && statSync(file).isDirectory()) throw new Error("That is a folder, not a file. A command such as ls shows what is in it.");
        if (!existsSync(file) || !statSync(file).isFile()) throw new Error("There is no such file in the workspace.");
        const bytes = readFileSync(file);
        if (bytes.subarray(0, 8000).includes(0)) throw new Error("That file is not text.");
        const kept = startOf(bytes);
        log(`${config.title}: read ${file}`);
        await move("Job", row.id, "finish", { exit: 0, output: kept.text, cut: kept.cut });
      } else {
        const file = within(folder, what);
        if (existsSync(file) && statSync(file).isDirectory()) throw new Error("That is a folder, not a file. Name a file in it.");
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(within(folder, what), text);
        log(`${config.title}: wrote ${file}`);
        await move("Job", row.id, "finish", { exit: 0, output: `Wrote ${Buffer.byteLength(text)} bytes to ${file}`, cut: false });
      }
    } catch (error) {
      if (error instanceof Ended) throw error;
      await move("Job", row.id, "fault", { why: String(error.message ?? error).slice(0, 400) });
    }
  }

  const taken = new Set();
  let leaving = false;
  const working = new Set(); // what is being worked on, each a promise
  async function jobs(rows) {
    for (const row of rows) {
      const { status: at, workspace, stopping: asked } = row.fields ?? {};
      if (at === "Running" && asked && running.has(row.id)) end(running.get(row.id));
      // A job of this machine that is called running and that this program never took was left by a run of the
      // program that ended without a word. Nobody is at it any more, and whoever watches is told at once.
      if (at === "Running" && workspaces.has(workspace) && !taken.has(row.id)) {
        taken.add(row.id);
        move("Job", row.id, "fault", { why: "The machine's program was restarted while this ran." }).catch(() => {});
      }
      if (at !== "Queued" || !workspaces.has(workspace) || status !== "Live" || leaving || taken.has(row.id)) continue;
      taken.add(row.id);
      // Each job runs beside the others, so a long one holds nothing up.
      const doing = work(row).catch((error) => { if (error instanceof Ended) finish(error.message); else log(`${config.title}: ${error.message}`); }).finally(() => working.delete(doing));
      working.add(doing);
    }
  }

  // ---- The whole of it

  /**
   * End what runs and say why it did not end by its own doing, before this program goes. Not for longer than a
   * command gets to end after it was told to.
   */
  async function halt(why) {
    leaving = true;
    for (const job of running.values()) { job.halted = why; end(job); }
    await Promise.race([Promise.allSettled([...working]), sleep(5000)]);
  }

  function finish(why) {
    if (stopping.signal.aborted) return;
    stopping.abort();
    for (const job of running.values()) end(job);
    if (why) log(`${config.title}: ${why}`);
    ended(why ?? null);
  }

  (async () => {
    try {
      const host = await join();
      if (host === null) return;
      status = host.status;
      // It goes by the name it was given in the forge, and is kept on this computer once Molten has taken it.
      config.title = host.title;
      joined(config);
      await offerFolders();
      log(`${config.title}: joined ${config.url} as ${about(config.name).name}, offering ${config.folders.map((f) => f.path).join(", ")}`);
      if (status === "Joined") log(`${config.title}: waiting for an admin of the forge to admit this machine, in the Machines app.`);
      follow("Host", async (rows) => {
        const mine = rows.find((r) => r.id === config.host);
        if (!mine?.fields) return;
        const was = status;
        status = mine.fields.status;
        if (status === "Gone") {
          // What ran when the machine was removed is said to have been cut short, while the key still says anything.
          await halt("The machine was removed while this ran.");
          removed(config);
          return finish("This machine was removed from the forge.");
        }
        if (status === "Live" && was === "Joined") log(`${config.title}: admitted. Taking up jobs.`);
        // What was asked while this program was away is taken up now.
        if (status === "Live" && was !== "Live") await jobs(await every("Job")).catch(() => {});
      });
      follow("Job", jobs);
      const beating = setInterval(async () => {
        if (status !== "Live" && status !== "Away") return;
        const said = await move("Host", config.host, "beat").catch((error) => { if (error instanceof Ended) finish(error.message); return null; });
        if (said?.ok) status = said.body.fields.status;
      }, 120_000);
      stopping.signal.addEventListener("abort", () => clearInterval(beating));
    } catch (error) {
      finish(error instanceof Ended ? error.message : `stopped: ${error.message}`);
    }
  })();

  return {
    done,
    /** End what runs, say that the machine is going, and stop. */
    async stop() {
      if (stopping.signal.aborted) return;
      // What runs is ended and said to have been, before the machine says it is going.
      await halt("The machine's program was stopped while this ran.");
      await move("Host", config.host, "leave").catch(() => null);
      finish();
      log(`${config.title}: stopped.${status === null ? "" : ` Start it again with: node ${here()} run`}`);
    },
  };
}

// ---- What is kept on this computer

/** This program's own file as somebody would type it: by its name where they are, and from their home otherwise. */
function here() {
  const file = fileURLToPath(import.meta.url);
  if (dirname(file) === process.cwd()) return basename(file);
  const mine = resolve(homedir());
  return file.startsWith(`${mine}${sep}`) ? `~/${file.slice(mine.length + 1)}` : file;
}

const fileOf = (host) => join(home(), `${host}.json`);
function saved() {
  if (!existsSync(home())) return [];
  return readdirSync(home()).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(home(), f), "utf8")));
}
function save(config) {
  mkdirSync(home(), { recursive: true, mode: 0o700 });
  writeFileSync(fileOf(config.host), `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
}

function options(args) {
  const out = { rest: [], folders: [] };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--folder") out.folders.push(args[++i]);
    else if (args[i] === "--name") out.name = args[++i];
    else if (args[i] === "--timeout") out.timeout = Number(args[++i]);
    else out.rest.push(args[i]);
  }
  return out;
}

const USAGE = `molten-machine ${VERSION}: attach this computer to a Molten forge.

  node molten-machine.mjs join <address> <code> [--folder <path>]... [--name <name>] [--timeout <seconds>]
  node molten-machine.mjs run
  node molten-machine.mjs list
  node molten-machine.mjs forget <id>

The address and the code come from the Machines app ("Attach a machine"). Without --folder the folder you are in
is offered. A command runs as ${userInfo().username} and can reach everything that user can: a folder is where it
starts, not a fence.`;

async function main(args) {
  const [command, ...more] = args;
  const said = options(more);
  if (command === "join") {
    const [url, code] = said.rest;
    if (!url || !code) throw new Error(USAGE);
    const folders = (said.folders.length > 0 ? said.folders : [process.cwd()]).map((path) => {
      // A folder that is named from the home folder, where the shell was kept from saying which that is.
      const full = resolve(path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path);
      if (!existsSync(full) || !statSync(full).isDirectory()) throw new Error(`${full} is not a folder.`);
      return { path: realpathSync(full), title: basename(full) || full };
    });
    let address;
    try { address = new URL(url).origin; } catch { throw new Error(`${url} is not an address. It starts with http:// or https://, as in the command from the Machines app.`); }
    if (!/^https?:/.test(url)) throw new Error(`${url} is not an address. It starts with http:// or https://, as in the command from the Machines app.`);
    const config = { url: address, ...readCode(code), folders, title: "This machine", ...(said.name ? { name: said.name } : {}), ...(said.timeout > 0 ? { timeout: said.timeout } : {}) };
    // Kept only once Molten has taken it, so that a mistyped address or code is not tried for ever by `run`.
    return serve([config], (joined) => {
      save(joined);
      console.log(`Kept in ${fileOf(joined.host)}. Next time: node ${here()} run`);
    });
  }
  if (command === "run") {
    const all = saved();
    if (all.length === 0) throw new Error("Nothing was joined from here yet. Use `join` with the address and code from the Machines app.");
    return serve(all);
  }
  if (command === "list") {
    for (const c of saved()) console.log(`${c.host}  ${c.title}  ${c.url}  ${c.folders.map((f) => f.path).join(", ")}`);
    return;
  }
  if (command === "forget") {
    if (!said.rest[0] || !existsSync(fileOf(said.rest[0]))) throw new Error("Say which, by the id that `list` shows.");
    rmSync(fileOf(said.rest[0]));
    return;
  }
  console.log(USAGE);
}

async function serve(configs, joined = save) {
  console.log(`Commands run as ${userInfo().username} on ${hostname()} and can reach everything that user can.`);
  // A machine that was removed from its forge is forgotten here, so that `run` does not come back to it.
  const machines = configs.map((config) => startMachine(config, { joined, removed: (gone) => rmSync(fileOf(gone.host), { force: true }) }));
  let stopping = null;
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { stopping ??= Promise.all(machines.map((m) => m.stop())).then(() => process.exit(0)); });
  await Promise.all(machines.map((m) => m.done));
  if (!stopping) process.exit(2);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exit(1); });
}
