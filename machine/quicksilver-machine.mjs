#!/usr/bin/env node
// quicksilver-machine: attaches this machine to a Quicksilver forge, so that you and your agents can run commands and
// read and write files on it from there, and whoever you share it with.
//
//   node quicksilver-machine.mjs join <address> <code> [--name <name>] [--service]
//   node quicksilver-machine.mjs run            every machine that was joined from here before
//   node quicksilver-machine.mjs service        keep `run` going as a service of this user, also after a restart
//   node quicksilver-machine.mjs service off    take that service away again
//   node quicksilver-machine.mjs list           what was joined from here
//   node quicksilver-machine.mjs forget <id>    forget one of them
//
// The address and the code come from the Machines app of the forge ("Attach a machine"). The code is good once, for ten
// minutes: the program trades it for a key, which is kept in ~/.config/quicksilver-machine (or
// $QUICKSILVER_MACHINE_HOME), in a file that only you read, so `run` needs nothing more. A key ends after thirty days.
// The program asks Quicksilver for the next one ten days before, and if none has come it says from seven days before
// that the machine needs "New command". What was kept stays kept when a key is refused: only a machine that was removed
// from its forge is forgotten.
//
// One program at a time works for a machine. Where the service is installed, `join` gives it the new key and ends.
// Where another `run` or `join` is at it, that one goes on with the new key. `service` takes over from either.
//
// What it does: it dials out to Quicksilver and never listens. It says what this machine is, and waits for whoever
// attached it to admit it. Then it takes up jobs: a shell command, a text file read, a text file written. It sends back
// the end of what a command wrote and how it ended, and what it writes while somebody looks on (`system/channel.mjs`).
//
// It also has the agent programs of this machine, such as Claude Code and Codex, answer in Quicksilver: whoever may use
// the machine can connect one as a model there. Quicksilver sends what was asked, this program drives the other with
// the sign-in that it has here, and what it asks of Quicksilver's tools goes back to Quicksilver. Its own shell, file
// and web tools are off.
//
// Who it works for: whoever attached it, and whom they share it with in the Machines app. The app holds to that, and
// this program looks again at who asked and who said yes before it does anything. Both have it from Quicksilver, so attaching a
// machine is trusting that Quicksilver, and whoever runs it, with this user's account.
//
// What a job can reach: EVERYTHING THIS USER CAN. A command runs in a shell as the user who started this program, with
// their files, keys and network, and a file is read or written as that user. The folder of a job is where it starts and
// limits nothing. Start the program as a user, or in a container, that has only what you would hand over.
//
// It needs no packages and Node 22 or newer. Quicksilver hands it out as one file, which knows how to do all this but drive agent
// programs: that takes the `quicksilver` binary or a checkout, where the harness is beside it (`runner/harness/remote.mjs`).
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { constants, homedir, hostname, release, userInfo } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { joinRecord, openTalk } from "../system/channel.mjs";

export const VERSION = "0.8";
/**
 * The number of the way a machine and the Machines app talk: the code and what it is traded for, the moves below with
 * their inputs, and what this program sends when. It goes up when a program of the old number would not work any more.
 * Whatever is a machine in place of this program keeps to it, and passes `e2e/machine-run.mjs`.
 */
export const PROTOCOL = 4;
/** How much of a command's output, or of a file, goes back: the automaton keeps records small. */
const KEEP_BYTES = 8000;
/** The moves a machine's key is for. The Machines page asks for a key that is held to these. */
export const MOVES = ["Host.join", "Host.beat", "Host.leave", "Job.take", "Job.tail", "Job.finish", "Job.fault", "Job.vouch", "Job.rekey"];

/** What drives agent programs, and says which are here: a part of Quicksilver, and not of this program where it is a file of its own. */
const HARNESS = ["remote.mjs", "programs.mjs"].map((name) => new URL(`../runner/harness/${name}`, import.meta.url));
let harness = null;
const driving = () => (harness ??= existsSync(fileURLToPath(HARNESS[0])) ? Promise.all(HARNESS.map((url) => import(url.href))).then(([{ drive }, { programsHere }]) => ({ drive, programsHere })) : Promise.resolve(null));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Where this program keeps things if that is not the usual place, whole, since a service starts in another folder. */
const keptAt = () => (process.env.QUICKSILVER_MACHINE_HOME ? resolve(process.env.QUICKSILVER_MACHINE_HOME) : undefined);
const home = () => keptAt() ?? join(homedir(), ".config", "quicksilver-machine");
const stamp = () => new Date().toTimeString().slice(0, 8);

/** What the Machines page hands over: a code to fetch the key with, and which machine it is for, `<code>.<machine>`. */
export function readCode(said) {
  const [, code, host] = /^([A-Za-z0-9_-]{8,64})\.([A-Za-z0-9_.~-]{1,96})$/.exec(String(said).trim()) ?? [];
  if (!code) throw new Error("This is not a code from the Machines app. Copy the whole command from its page.");
  return { code, host };
}

/**
 * Trade a code for the key it stands for, as `{ forge, app, key }`: the key is for the Machines app of one forge.
 * Quicksilver gives it once, to whoever brings the code within ten minutes.
 */
export async function redeem(url, code) {
  const answer = await fetch(`${url}/auth/redeem`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) }).catch(() => null);
  if (!answer) throw new Error(`Nothing answers at ${url}. Copy the whole command from the Machines app.`);
  const said = await answer.json().catch(() => null);
  if (answer.status === 404) throw new Error("This code was used already, or is more than ten minutes old. \"New command\" on the machine's row in the Machines app makes another.");
  if (!answer.ok || typeof said?.key !== "string") throw new Error(`Quicksilver did not give a key for this code (${said?.error ?? answer.status}).`);
  if (typeof said.tenant !== "string" || typeof said.apps?.[0] !== "string") throw new Error("Quicksilver gave a key that does not say which forge's Machines it is for.");
  return { forge: said.tenant, app: said.apps[0], key: said.key };
}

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

/** A path as somebody says it: a full one, one from `~`, or one from the folder that a job starts in. */
export const pathFrom = (folder, path) => resolve(folder, path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path);

const system = () => ({ linux: "Linux", darwin: "macOS", win32: "Windows" }[process.platform] ?? process.platform);
/** What people call the system's version. On macOS the kernel's own number is another one. */
const systemVersion = () => { try { return process.platform === "darwin" ? execFileSync("/usr/bin/sw_vers", ["-productVersion"], { encoding: "utf8" }).trim() : release(); } catch { return release(); } };
const about = (name) => ({ name: name ?? hostname(), os: `${system()} ${systemVersion()} (${process.arch})`, user: userInfo().username, version: VERSION });
/** How often the program says it is there, and for how long a job may be quiet, from how long the forge waits for a machine. */
export const pace = (patience = 250) => ({ beat: Math.round(patience * 480), quiet: Math.max(5, Math.min(600, Math.round(patience * 0.36))) });

/**
 * What tells this machine from others, each hashed with `salt`: the id its system was given when it was installed, and
 * on Linux the id of this start of its kernel, which every container on it shares. A server says its own in
 * `machine.json` (`cli/offer.mjs`), and a program that has one of them runs on the machine that the server runs on.
 */
export function marksOf(salt) {
  const text = (file) => { try { return readFileSync(file, "utf8").trim(); } catch { return ""; } };
  let ids = [];
  if (process.platform === "darwin") {
    try { ids = [/"IOPlatformUUID" = "([^"]+)"/.exec(execFileSync("/usr/sbin/ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"], { encoding: "utf8" }))?.[1]]; } catch { /* none to go by */ }
  } else ids = [text("/etc/machine-id") || text("/var/lib/dbus/machine-id"), text("/proc/sys/kernel/random/boot_id")];
  return ids.filter(Boolean).map((id) => createHash("sha256").update(`${salt}/${id}`).digest("hex"));
}

const DAY = 86_400_000;
const RENEW_DAYS = 10; // so long before a key ends the next one is asked for
const WARN_DAYS = 7; // and so long before it is said that it ends, where there is no next one
/** When a key ends, as it says itself, or null for what is no key. */
export function endOfKey(key) {
  try { return JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString("utf8")).exp * 1000 || null; } catch { return null; }
}
/** How long after the last word on a command the next one goes, when it wrote more: the longer it runs, the longer. */
export const tellEvery = (told) => (told < 60 ? 2000 : told < 200 ? 10_000 : 30_000);

class Ended extends Error {}

/**
 * One attached machine at work until `stop()`. `config` is `{ url, forge, app, host, key, name?, timeout? }`. `log` hears what happens, a line at a time, `refused` that Quicksilver does not take the key any more,
 * `removed` that the forge has no such machine any more, and `renewed` the key that this one had before.
 */
export function startMachine(config, { log = (line) => console.log(`${stamp()} ${line}`), joined = () => {}, refused = () => {}, removed = () => {}, renewed = () => {} } = {}) {
  config.title ??= "This machine"; // until Quicksilver has said what it is called there
  const base = `${config.url.replace(/\/+$/, "")}/api/tenants/${config.forge}/automatons/${config.app}`;
  /** The live channel of a record, for `joinRecord` and `openTalk`, with the key of now. */
  const channel = (record, id) => ({ token: () => config.key, address: `${config.url.replace(/\/+$/, "").replace(/^http/, "ws")}/tenants/${config.forge}/apps/${config.app}/ws/${record}/${encodeURIComponent(id)}` });
  const stopping = new AbortController();
  const running = new Map(); // job id -> { child, stopped }
  let status = null;
  let ended = null;
  const done = new Promise((r) => { ended = r; });

  async function call(method, path, body) {
    const headers = { Authorization: `Bearer ${config.key}` };
    if (method === "POST") Object.assign(headers, { "Content-Type": "application/json", "Idempotency-Key": randomBytes(12).toString("hex") });
    const answer = await fetch(`${base}/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: method === "GET" ? stopping.signal : undefined });
    const said = await answer.json().catch(() => null);
    // A key reaches what its person reaches, so it finds no Machines app once they left the forge or the app was put away.
    if ((answer.status === 403 && said?.code === "not_a_member") || (answer.status === 404 && said?.code === "no_such_automaton")) {
      const why = "Whoever attached this machine is not in its forge any more, or the Machines app was put away there. What is kept here stays, and `run` tries again.";
      refused(config, why);
      throw new Ended(why);
    }
    // The key was taken back, or it ran out: nothing more can be done with it until there is another.
    if (answer.status === 401) {
      const why = `${said?.code === "delegation_ended" ? "The key of this machine was taken back." : (endOfKey(config.key) ?? Infinity) < Date.now() ? "The key of this machine has ended." : "Quicksilver does not take this machine's key any more."} "New command" on its row in the Machines app starts it again. What is kept here stays.`;
      refused(config, why);
      throw new Ended(why);
    }
    return { status: answer.status, ok: answer.ok, body: said, why: said?.why ?? said?.error ?? `Quicksilver answered ${answer.status}` };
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

  // ---- Saying what this machine is, and hearing who may use it

  let programKey; // what the node calls the agent of this key: what this machine's jobs are held to
  let shared = null; // who may use it, as its record has it: { keeper, people, everyone }
  const worksFor = (who) => shared !== null && (who === shared.keeper || shared.everyone || shared.people.includes(who));
  /** Why this machine does not do what was asked, by who asked and who said yes, or null where it does. */
  const refusal = (f) => ([f.requester, ...(f.answered_by ? [f.answered_by] : [])].every(worksFor) ? null : "This machine is not shared with whoever asked for this, or said yes to it.");

  /** Whether the server runs on this machine too. It says what to know it by, and one that says nothing is somewhere else. */
  async function onServer() {
    const answer = await fetch(new URL("/apps/quicksilver/ui/machine.json", config.url), { signal: stopping.signal });
    if (answer.status >= 500) throw new Error(`Quicksilver answered ${answer.status}`);
    const said = answer.ok ? (await answer.json().catch(() => null))?.runs_on : null;
    return Array.isArray(said?.marks) && marksOf(said.salt).some((mark) => said.marks.includes(mark));
  }

  /** The agent programs here that this program can drive, for whoever connects one in Quicksilver. */
  let programs = "";
  async function lookForPrograms() {
    const at = await driving();
    return at ? JSON.stringify(at.programsHere()) : "";
  }

  async function join() {
    programs = await lookForPrograms();
    for (let wait = 1000; !stopping.signal.aborted; wait = Math.min(wait * 2, 60_000)) {
      const sayIt = (what) => call("POST", `tdata/Host('${config.host}')/App.join`, what).catch((error) => {
        if (error instanceof Ended) throw error;
        // Nothing answered there at all: say where, since a mistyped address is the usual reason.
        return { ok: false, why: error.message === "fetch failed" ? `nothing answers at ${config.url}` : error.message };
      });
      const said = await onServer().then((on_server) => sayIt({ ...about(config.name), program: place().slice(0, 300), programs, key_ends: endOfKey(config.key), on_server }), (error) => ({ ok: false, why: error.message === "fetch failed" ? `nothing answers at ${config.url}` : error.message }));
      if (said.ok) return said.body.fields;
      // A machine that was removed from the forge while this program was not running is not tried for ever.
      if (said.status < 500 && /was removed/.test(said.why ?? "")) { removed(config); throw new Ended("This machine was removed from the forge. Attach it again from the Machines app."); }
      log(`${config.title}: could not join (${said.why}). Trying again in ${Math.round(wait / 1000)} s.`);
      await sleep(wait);
    }
    return null;
  }

  // ---- The key's end

  /** Ask Quicksilver for the key after this one, and go on with it. Says whether it gave one. */
  async function renew() {
    const was = config.key;
    const answer = await fetch(`${config.url.replace(/\/+$/, "")}/auth/renew`, { method: "POST", headers: { Authorization: `Bearer ${was}` }, signal: stopping.signal }).catch(() => null);
    const said = answer?.ok ? await answer.json().catch(() => null) : null;
    if (typeof said?.key !== "string" || config.key !== was) return false;
    config.key = said.key;
    renewed(config, was);
    log(`${config.title}: has its next key, which lasts until ${new Date(said.expiresAt).toDateString()}.`);
    await join(); // which says when the machine's key ends now
    return true;
  }
  let warned = 0;
  async function lookAtKey() {
    const ends = endOfKey(config.key);
    const days = (ends - Date.now()) / DAY;
    if (days > RENEW_DAYS || (await renew())) return;
    if (days < WARN_DAYS && Date.now() - warned > DAY) {
      warned = Date.now();
      log(`${config.title}: ITS KEY ENDS ${days < 1 ? "WITHIN A DAY" : `IN ${Math.floor(days)} DAY${days < 2 ? "" : "S"}`} (${new Date(ends).toLocaleString()}). Whoever attached this machine presses "New command" on its row in the Machines app before that.`);
    }
  }

  // ---- Jobs

  /** Hold a job to the key that this machine has now, where it was asked while it had another. */
  const mine = async (row) => {
    if (row.fields.program_key !== programKey) await move("Job", row.id, "rekey", { machine: config.host });
  };

  function end(job) {
    const child = job.child;
    try { process.kill(process.platform === "win32" ? child.pid : -child.pid, "SIGTERM"); } catch { /* gone already */ }
    setTimeout(() => { try { process.kill(process.platform === "win32" ? child.pid : -child.pid, "SIGKILL"); } catch { /* gone */ } }, 3000).unref();
  }

  /**
   * Say what a job writes to whoever has it open, as it writes it. Nothing is sent before somebody asks, with a signal
   * on `output`, and then the whole of what `shown` gives, and after that what has changed: `{ skip, keep, text }` is
   * the text from before, `keep` characters of it from `skip` on, and then `text`.
   */
  function tellLive(id, shown) {
    let before = null; // what whoever listens has, null before anybody asked and "" for somebody who has nothing yet
    let anew = false;
    const line = joinRecord({
      ...channel("Job", id),
      onShown: () => line.send("output", { ready: true }),
      onSignal: (name) => { if (name === "output") [before, anew] = ["", true]; },
    });
    const telling = setInterval(() => {
      if (before === null) return;
      const now = shown();
      if (!anew && now === before) return;
      // The end of a long output moves on: what was said of it before begins somewhere in what is there now.
      const skip = now.startsWith(before) ? 0 : before.indexOf(now.slice(0, 200));
      const keep = anew || skip < 0 || !now.startsWith(before.slice(skip)) ? 0 : before.length - skip;
      if (line.send("output", { skip: Math.max(0, skip), keep, text: now.slice(keep) })) [before, anew] = [now, false];
    }, 150);
    return { close: () => { clearInterval(telling); line.close(); } };
  }

  function exec(id, folder, command, started) {
    return new Promise((over) => {
      // Nobody sits at a terminal here, and most programs that are told so leave colours and progress bars out.
      const env = { ...process.env, NO_COLOR: "1", TERM: "dumb" };
      delete env.FORCE_COLOR;
      const child = spawn(command, { cwd: folder, env, shell: true, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
      const job = { child, started, late: false, halted: false, lost: false };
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
      const live = tellLive(id, () => now().output);
      // What it has written so far, at first every two seconds while that changes, and every thirty at the latest to
      // say it still runs.
      const telling = setInterval(async () => {
        const shown = now();
        const silent = Date.now() - saidAt;
        if (silent < (shown.output === said ? keepAlive : Math.min(tellEvery(tails), keepAlive))) return;
        said = shown.output;
        saidAt = Date.now();
        tails++;
        const heard = await move("Job", id, "tail", shown).catch(() => null);
        if (heard && !heard.ok && heard.status < 500) lookAfter(id);
      }, 2000);
      const limit = setTimeout(() => { job.late = true; end(job); }, (config.timeout ?? 600) * 1000);
      child.once("error", (error) => { all += `\n${error.message}`; });
      child.once("close", (code, signal) => {
        clearInterval(telling);
        clearTimeout(limit);
        live.close();
        running.delete(id);
        if (job.late) all += `\n[ended by quicksilver-machine after ${config.timeout ?? 600} seconds]`;
        over({ exit: code ?? 128 + (constants.signals[signal] ?? 0), halted: job.halted, lost: job.lost, ...now() });
      });
    });
  }

  async function work(row) {
    const { kind, what, text } = row.fields;
    await mine(row);
    let why = refusal(row.fields);
    if (why) {
      // It may have been shared a moment ago, which this program has not heard yet.
      const now = await call("GET", `tdata/Host('${encodeURIComponent(config.host)}')`);
      if (now.ok) shared = now.body.fields;
      why = refusal(row.fields);
    }
    if (why) {
      log(`${config.title}: not done, since it is not shared with whoever asked: ${what}`);
      return void await move("Job", row.id, "fault", { why });
    }
    const took = await move("Job", row.id, "take", { machine: config.host, quiet });
    // Somebody took it back, or it ran out of time, between the reading and the taking. Or the Machines app does not let it
    // run any more, which the job says then.
    if (!took.ok) return void await move("Job", row.id, "fault", { why: took.why.slice(0, 400) });
    try {
      const folder = pathFrom(homedir(), row.fields.folder);
      if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new Error(`There is no folder ${folder} on this machine.`.slice(0, 400));
      if (kind === "Exec") {
        log(`${config.title}: runs in ${folder}: ${what}`);
        const { halted, lost, ...ran } = await exec(row.id, folder, what, took.body?.fields?.started);
        log(`${config.title}: ended with ${ran.exit}: ${what}`);
        // The forge gave this run up, and the job may be asked again by now: nothing said here would be about it.
        if (lost) return;
        // What this program ended because it was stopped itself did not end by its own doing, and says so. What it
        // wrote until then is kept.
        if (halted) {
          await move("Job", row.id, "tail", { output: ran.output, cut: ran.cut }).catch(() => {});
          await move("Job", row.id, "fault", { why: halted });
        } else await move("Job", row.id, "finish", ran);
      } else if (kind === "Read") {
        const file = pathFrom(folder, what);
        if (existsSync(file) && statSync(file).isDirectory()) throw new Error("That is a folder, not a file. A command such as ls shows what is in it.");
        if (!existsSync(file) || !statSync(file).isFile()) throw new Error("There is no such file.");
        const bytes = readFileSync(file);
        if (bytes.subarray(0, 8000).includes(0)) throw new Error("That file is not text.");
        const kept = startOf(bytes);
        log(`${config.title}: read ${file}`);
        await move("Job", row.id, "finish", { exit: 0, output: kept.text, cut: kept.cut });
      } else {
        const file = pathFrom(folder, what);
        if (existsSync(file) && statSync(file).isDirectory()) throw new Error("That is a folder, not a file. Name a file in it.");
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, text);
        log(`${config.title}: wrote ${file}`);
        await move("Job", row.id, "finish", { exit: 0, output: `Wrote ${Buffer.byteLength(text)} bytes to ${file}`, cut: false });
      }
    } catch (error) {
      if (error instanceof Ended) throw error;
      await move("Job", row.id, "fault", { why: String(error.message ?? error).slice(0, 400) });
    }
  }

  const taken = new Set(); // every job this run of the program took up
  const atWork = new Set(); // the ones it is at now
  const anew = new Set(); // the ones of those that were asked again meanwhile, to be looked at once it is done with them
  let leaving = false;
  let quiet = 90; // for how many seconds a job may say nothing before the forge takes it for lost
  let keepAlive = 30_000;
  const working = new Set(); // what is being worked on, each a promise
  // What a person allowed for good: exactly that, asked anew by the same agent of the same person, does not wait. The
  // job that holds the yes says so to the new one (`Job.vouch`), and the new one checks that it is the same.
  const standing = new Map(); // what was asked -> the job whose yes to it stands
  const standingRows = new Map(); // that job -> what it says
  const vouched = new Set(); // the requests that were passed on once
  const same = (f) => JSON.stringify([f.requester, f.agent, f.machine, f.folder, f.kind, f.what, f.text]);
  /** One job as it is in the forge now, or null if that cannot be read. */
  async function look(id) {
    const said = await call("GET", `tdata/Job('${encodeURIComponent(id)}')`).catch(() => null);
    return said?.ok ? { id, fields: said.body.fields } : null;
  }
  /**
   * A command runs here and its job does not say so. Either the row is an old one, or this machine was out of touch for so
   * long that the forge took the job for lost. Then nobody can see or stop the command any more, and it may be asked again
   * beside itself, so it is ended.
   */
  async function lookAfter(id) {
    const job = running.get(id);
    const row = job && (await look(id));
    if (!row || running.get(id) !== job || (row.fields.status === "Running" && row.fields.started === job.started)) return;
    if (!job.lost) log(`${config.title}: ends what ran while this machine was out of touch: ${row.fields.what}`);
    job.lost = true;
    end(job);
  }
  async function jobs(rows) {
    for (const row of rows) {
      if (!row.fields) continue;
      if (row.fields.standing) { standing.set(same(row.fields), row.id); standingRows.set(row.id, row.fields); }
      else if (standing.get(same(row.fields)) === row.id) standing.delete(same(row.fields));
    }
    for (const row of rows) {
      const { status: at, machine, stopping: asked } = row.fields ?? {};
      if (machine !== config.host) continue;
      if (at === "Waiting" && status === "Live" && !leaving && !vouched.has(row.id)) {
        const yes = standing.get(same(row.fields));
        if (yes && yes !== row.id) {
          vouched.add(row.id);
          log(`${config.title}: allowed for good before, so it does not wait: ${row.fields.what}`);
          mine({ id: yes, fields: standingRows.get(yes) }).then(() => move("Job", yes, "vouch", { job: row.id })).catch(() => {});
        }
      }
      if (at === "Running" && asked && running.has(row.id)) end(running.get(row.id));
      if (at !== "Running" && running.has(row.id)) lookAfter(row.id);
      if (at === "Queued" && atWork.has(row.id)) anew.add(row.id);
      // A job of this machine that is called running and that this program never took was left by a run of the
      // program that ended without a word. Nobody is at it any more, and whoever watches is told at once.
      if (at === "Running" && !taken.has(row.id)) {
        taken.add(row.id);
        mine(row).then(() => move("Job", row.id, "fault", { why: "The machine's program was restarted while this ran." })).catch(() => {});
      }
      if (at !== "Queued" || status !== "Live" || leaving || atWork.has(row.id)) continue;
      taken.add(row.id);
      atWork.add(row.id);
      // Each job runs beside the others, so a long one holds nothing up. One that was allowed for good may come
      // again once it has ended.
      const doing = work(row).catch((error) => { if (error instanceof Ended) finish(error.message); else log(`${config.title}: ${error.message}`); }).finally(async () => {
        working.delete(doing);
        atWork.delete(row.id);
        const next = anew.delete(row.id) && !leaving && (await look(row.id));
        if (next) await jobs([next]);
      });
      working.add(doing);
    }
  }

  // ---- Agent programs that answer in Quicksilver

  const sessions = new Map(); // session id -> a way to end it, for those that go on
  const met = new Set(); // every session that this run of the program looked at
  async function answer(rows) {
    for (const { id, fields: f } of rows) {
      if (!f || f.machine !== config.host || f.status !== "Open" || met.has(id) || leaving) continue;
      met.add(id);
      const at = await driving();
      if (!at || !worksFor(f.requester) || (f.requester !== shared.keeper && !worksFor(f.person))) { log(`${config.title}: ${f.program} was asked for, and not started.`); continue; }
      log(`${config.title}: ${f.program} answers in Quicksilver${f.run ? "" : ", to see that it works"}.`);
      const talk = openTalk({
        // Only Quicksilver's own runner is answered, which is who opened the session.
        ...channel("Session", id), from: f.runner, onMessage: (said) => program.hear(said),
        onRecord: (row) => { if (row.fields.status !== "Open") over(); }, onLost: (why) => { log(`${config.title}: ${f.program} was stopped: ${why}.`); over(); },
      });
      const program = at.drive(f.program, (said) => talk.send(said));
      const over = () => { if (sessions.delete(id)) { program.stop(); talk.close(); } };
      sessions.set(id, over);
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
    for (const over of [...sessions.values()]) over();
    let limit;
    await Promise.race([Promise.allSettled([...working]), new Promise((over) => { limit = setTimeout(over, 5000); })]);
    clearTimeout(limit);
  }

  function finish(why) {
    if (stopping.signal.aborted) return;
    stopping.abort();
    for (const job of running.values()) end(job);
    for (const over of [...sessions.values()]) over();
    if (why) log(`${config.title}: ${why}`);
    ended(why ?? null);
  }

  async function beat() {
    if ((status !== "Live" && status !== "Away") || leaving) return;
    const was = status;
    const said = await move("Host", config.host, "beat").catch((error) => { if (error instanceof Ended) finish(error.message); return null; });
    if (!said?.ok || leaving) return;
    status = said.body.fields.status;
    // What was asked while it was taken for gone is taken up now.
    if (status === "Live" && was !== "Live") takeUp();
  }

  /** Take up what lies queued now. Quicksilver may be away again just then, which ends nothing here. */
  async function takeUp() {
    for (let wait = 500; status === "Live" && !leaving && !stopping.signal.aborted; wait = Math.min(wait * 2, 30_000)) {
      try { return await jobs(await every("Job")); } catch (error) { if (error instanceof Ended) return finish(error.message); }
      await sleep(wait);
    }
  }

  (async () => {
    try {
      const host = await join();
      if (host === null) return;
      status = host.status;
      programKey = host.program_key;
      shared = host;
      const { beat: between, quiet: mayBeQuiet } = pace(host.patience);
      quiet = mayBeQuiet;
      keepAlive = quiet >= 90 ? 30_000 : quiet * 250;
      // It goes by the name it was given in the forge, and is kept on this machine once Quicksilver has taken it.
      config.title = host.title;
      joined(config);
      log(`${config.title}: joined ${config.url} as ${about(config.name).name}`);
      if (status === "Joined") log(`${config.title}: waiting to be admitted by whoever attached it, in the Machines app.${host.on_server && !host.allowed_by ? " The server runs on this machine, so an owner of the server allows it there first." : ""}`);
      follow("Host", async (rows) => {
        const mine = rows.find((r) => r.id === config.host);
        if (!mine?.fields) return;
        const was = status;
        status = mine.fields.status;
        shared = mine.fields;
        if (status === "Gone") {
          // What ran when the machine was removed is said to have been cut short, while the key still says anything.
          await halt("The machine was removed while this ran.");
          removed(config);
          return finish("This machine was removed from the forge.");
        }
        if (status === "Live" && was === "Joined") log(`${config.title}: admitted. Taking up jobs.`);
        // Somebody's page took this machine for gone, or time ran out on it, and it is here: it says so at once.
        if (status === "Away" && was === "Live" && !leaving) return beat();
        // What was asked while this program was away is taken up now.
        if (status === "Live" && was !== "Live") takeUp();
      });
      follow("Job", jobs);
      follow("Session", answer);
      // A program that was installed or taken away is said to be, as it is at the start.
      const looking = setInterval(async () => { if (!leaving && status !== null && (await lookForPrograms()) !== programs) await join().catch((error) => { if (error instanceof Ended) finish(error.message); }); }, 20_000);
      const beating = setInterval(beat, between);
      const lookAgain = setInterval(() => lookAtKey().catch(() => {}), 6 * 3600_000);
      stopping.signal.addEventListener("abort", () => { clearInterval(beating); clearInterval(lookAgain); clearInterval(looking); });
      lookAtKey().catch(() => {});
    } catch (error) {
      finish(error instanceof Ended ? error.message : `stopped: ${error.message}`);
    }
  })();

  return {
    done,
    renew,
    /** End what runs, say that the machine is going, and stop. */
    async stop({ quietly = false } = {}) {
      if (stopping.signal.aborted) return;
      // What runs is ended and said to have been, before the machine says it is going.
      await halt("The machine's program was stopped while this ran.");
      await move("Host", config.host, "leave").catch(() => null);
      finish();
      if (!quietly) log(`${config.title}: stopped.${status === null ? "" : ` Start it again with: ${again("run")}`}`);
    },
  };
}

// ---- What is kept on this machine

/**
 * How this program is called where it is not a file of its own: in the `quicksilver` binary (cli/machine.mjs). `words`
 * is what a person types before `run`, `program` what `ps` shows of it, and `args` what starts it, for the service.
 */
let part = null;
const again = (rest) => (part ? `${part.words} ${rest}` : `node ${here()} ${rest}`);

/** This program's own file as somebody would type it from anywhere: from their home if it is in there. */
function place() {
  if (part) return part.words;
  const file = fileURLToPath(import.meta.url);
  const mine = resolve(homedir());
  return file.startsWith(`${mine}${sep}`) ? `~/${file.slice(mine.length + 1)}` : file;
}
/** And as they would type it where they are: by its name alone if it is in this folder. */
function here() {
  const file = fileURLToPath(import.meta.url);
  return dirname(file) === process.cwd() ? basename(file) : place();
}

// ---- Running as a service of this user, so that a machine comes back after a restart

const SERVICE = process.env.QUICKSILVER_MACHINE_SERVICE ?? "quicksilver-machine";
/**
 * What the service starts the program with. Version managers and Homebrew keep each Node in a folder named after its
 * version, which goes away with an upgrade. Then the newest Node beside it takes its place, whose own folder also
 * goes on the PATH, or else whichever Node is on the PATH. `$0` is the Node it was set up with and the first
 * argument where others like it would be.
 */
const START = 'n=$0; like=$1; shift; if [ ! -x "$n" ]; then IFS=; n=$(ls -tL $like 2>/dev/null | head -n 1); if [ -x "$n" ]; then PATH="${n%/*}:$PATH"; export PATH; else n=node; fi; fi; exec "$n" "$@"';
export const starting = (node, args) => ["/bin/sh", "-c", START, node, node.replace(/^(.*\/)[^/]*\d+\.\d+[^/]*(?=\/)/, "$1*"), ...args];
/** The file that tells this system to keep `run` going, and what is in it. Null where this program knows no way. */
export function serviceFile({ platform = process.platform, node = process.execPath, program = fileURLToPath(import.meta.url), name = SERVICE, kept = keptAt(), path = process.env.PATH ?? "" } = {}) {
  const args = part ? [...part.args, "run", "--service"] : starting(node, [program, "run", "--service"]);
  if (platform === "linux") {
    // systemd takes `%` for itself in every line, and `$` in the command. Only the program is told to end (KillMode):
    // it ends what it runs itself, and says that it was cut short.
    const said = (text) => `"${text.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("%", "%%")}"`;
    return {
      path: join(homedir(), ".config/systemd/user", `${name}.service`),
      text: `[Unit]\nDescription=quicksilver-machine: works for a Quicksilver forge on this machine\nAfter=network-online.target\n\n[Service]\nExecStart=${args.map((a) => said(a).replaceAll("$", "$$$$")).join(" ")}\nRestart=always\nRestartSec=10\nKillMode=mixed\nEnvironment=${said(`PATH=${path}`)}\n${kept ? `Environment=${said(`QUICKSILVER_MACHINE_HOME=${kept}`)}\n` : ""}\n[Install]\nWantedBy=default.target\n`,
    };
  }
  if (platform === "darwin") {
    const xml = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
    const env = { PATH: path, ...(kept ? { QUICKSILVER_MACHINE_HOME: kept } : {}) };
    return {
      path: join(homedir(), "Library/LaunchAgents", `software.quicksilver.${name}.plist`),
      text: `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n<key>Label</key><string>software.quicksilver.${xml(name)}</string>\n<key>ProgramArguments</key><array>${args.map((a) => `<string>${xml(a)}</string>`).join("")}</array>\n<key>EnvironmentVariables</key><dict>${Object.entries(env).map(([k, v]) => `<key>${k}</key><string>${xml(v)}</string>`).join("")}</dict>\n<key>RunAtLoad</key><true/>\n<key>KeepAlive</key><true/>\n<key>ExitTimeOut</key><integer>20</integer>\n<key>StandardOutPath</key><string>${xml(join(home(), "service.log"))}</string>\n<key>StandardErrorPath</key><string>${xml(join(home(), "service.log"))}</string>\n</dict></plist>\n`,
    };
  }
  return null;
}

/** Whether the service is installed here and works from the same kept folder as this run of the program. */
function serviced() {
  const file = serviceFile();
  if (!file || !existsSync(file.path)) return false;
  const kept = (text) => text.split("\n").map((line) => line.match(/QUICKSILVER_MACHINE_HOME(?:=|<\/key><string>)([^"<]*)/)?.[1]).find(Boolean) ?? null;
  return kept(readFileSync(file.path, "utf8")) === kept(file.text);
}

/**
 * Keep `run` going as a service of this user, or take that away again. Says what it did and how to look at it, and
 * answers whether the service runs now.
 */
async function service(off) {
  const file = serviceFile();
  if (!file) throw new Error(`This program does not know how to be a service on ${system()}. Start it with \`run\` from whatever starts programs here.`);
  const sh = (command, args) => execFileSync(command, args, { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
  const quietly = (command, args) => { try { sh(command, args); } catch { /* it was not there */ } };
  const linux = process.platform === "linux";
  // On macOS: the session of this user at the screen, and this service in it.
  const session = `gui/${userInfo().uid}`;
  const label = basename(file.path, ".plist");
  const there = (what) => { try { sh("launchctl", ["print", what]); return true; } catch { return false; } };
  /** Take the service out of the session, and wait until what ran has ended: it cannot be put in again before. */
  const takeOut = () => {
    quietly("launchctl", ["bootout", `${session}/${label}`]);
    for (let i = 0; i < 100 && there(`${session}/${label}`); i++) sh("/bin/sleep", ["0.25"]);
  };
  if (off) {
    if (linux) quietly("systemctl", ["--user", "disable", "--now", `${SERVICE}.service`]);
    else takeOut();
    rmSync(file.path, { force: true });
    if (!linux) rmSync(join(home(), "service.log"), { force: true });
    if (linux) quietly("systemctl", ["--user", "daemon-reload"]);
    console.log(`The service is gone. What was joined from here is still kept: ${again("run")} starts it by hand.`);
    return false;
  }
  if (saved().length === 0) throw new Error("Nothing was joined from here yet. Use `join` with the address and code from the Machines app first.");
  mkdirSync(dirname(file.path), { recursive: true });
  writeFileSync(file.path, file.text);
  let started = true;
  try {
    if (linux) {
      sh("systemctl", ["--user", "daemon-reload"]);
      sh("systemctl", ["--user", "enable", `${SERVICE}.service`]);
      // Whatever was started by hand from the same kept folder ends, and the service goes on with its machines.
      await endOthers();
      sh("systemctl", ["--user", "restart", `${SERVICE}.service`]);
    } else if (there(session)) {
      takeOut();
      await endOthers();
      const putIn = () => sh("launchctl", ["bootstrap", session, file.path]);
      // One that was switched off before is refused until it is switched on.
      try { putIn(); } catch { sh("launchctl", ["enable", `${session}/${label}`]); putIn(); }
    } else started = false; // Nobody is signed in at the screen. launchd finds the file when somebody is.
  } catch (error) {
    throw new Error(`${file.path} is written, but this system did not start it: ${String(error.stderr || error.message).trim()}`);
  }
  console.log(started ? `quicksilver-machine now runs as a service of ${userInfo().username}, and starts again by itself (${file.path}).`
    : `quicksilver-machine is a service of ${userInfo().username} from the next time they sign in at this Mac's screen (${file.path}).`);
  if (linux) {
    console.log(`  What it says:  journalctl --user -u ${SERVICE} -f`);
    // Without this a user's services run only while that user is signed in.
    let lingers = false;
    try { lingers = /Linger=yes/.test(sh("loginctl", ["show-user", userInfo().username, "--property=Linger"])); } catch { /* no loginctl */ }
    if (!lingers) console.log(`  It runs while ${userInfo().username} is signed in. For it to start with the machine:  loginctl enable-linger ${userInfo().username}`);
  } else {
    console.log(`  What it says:  tail -f ${join(home(), "service.log")}`);
    console.log(`  It runs while ${userInfo().username} is signed in at this Mac's screen: signing out ends it, and signing in starts it again.`);
  }
  console.log(`  To take it away:  ${again("service off")}`);
  return started;
}

const fileOf = (host) => join(home(), `${host}.json`);
const read = (file) => { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return null; } };
function saved() {
  if (!existsSync(home())) return [];
  return readdirSync(home()).filter((f) => f.endsWith(".json")).map((f) => read(join(home(), f))).filter(Boolean);
}
/** Written beside its place and moved there, so that another run of the program never reads half of it. */
function save(config) {
  mkdirSync(home(), { recursive: true, mode: 0o700 });
  const beside = `${fileOf(config.host)}.${process.pid}`;
  writeFileSync(beside, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  renameSync(beside, fileOf(config.host));
}
/** Whether what is kept of a machine is still what this run of the program works with, and not a newer key. */
const current = (config) => read(fileOf(config.host))?.key === config.key;

// ---- One program for each machine
//
// Whoever works for a machine keeps a file beside its key that says which process it is. A process that ended
// without taking its file away holds nothing.

const lockOf = (host) => join(home(), `${host}.lock`);
const mine = new Set(); // the machines this process holds
process.on("exit", () => { for (const host of mine) letGo(host); });
function letGo(host) {
  if (mine.delete(host) && read(lockOf(host))?.pid === process.pid) rmSync(lockOf(host), { force: true });
}
/** The process that works for this machine now, if it is another one: `{ pid, service }`. */
function holder(host) {
  const by = read(lockOf(host));
  if (!by || by.pid === process.pid) return null;
  try { process.kill(by.pid, 0); } catch (error) { if (error.code !== "EPERM") return null; }
  // After a restart of the machine the number may be some other program's.
  try { return execFileSync("ps", ["-o", "args=", "-p", String(by.pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).includes(by.program) ? by : null; } catch { return by; }
}
/** Take a machine for this process. Null when it has it, or whichever other process does. */
function hold(host, service = false) {
  if (mine.has(host)) return null;
  mkdirSync(home(), { recursive: true, mode: 0o700 });
  const beside = `${lockOf(host)}.${process.pid}`;
  writeFileSync(beside, JSON.stringify({ pid: process.pid, service, program: part?.program ?? basename(fileURLToPath(import.meta.url)) }), { mode: 0o600 });
  try {
    for (;;) {
      // A link is made whole or not at all, and only where there is none. Not every file system has links.
      try {
        try { linkSync(beside, lockOf(host)); } catch (error) { if (error.code === "EEXIST") throw error; writeFileSync(lockOf(host), readFileSync(beside), { mode: 0o600, flag: "wx" }); }
        mine.add(host);
        return null;
      } catch (error) { if (error.code !== "EEXIST") throw error; }
      const by = holder(host);
      if (by) return by;
      rmSync(lockOf(host), { force: true });
    }
  } finally { rmSync(beside, { force: true }); }
}
/** End every run of this program that was started by hand and holds one of the machines kept here. */
async function endOthers() {
  const others = () => saved().map((c) => holder(c.host)).filter((by) => by && !by.service);
  for (const pid of new Set(others().map((by) => by.pid))) try { process.kill(pid, "SIGTERM"); } catch { /* gone */ }
  // What runs gets a few seconds to end. The service waits for whatever takes longer.
  for (let i = 0; i < 40 && others().length > 0; i++) await sleep(250);
}

function options(args) {
  const out = { rest: [] };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--service") out.service = true;
    else if (args[i] === "--name") out.name = args[++i];
    else if (args[i] === "--timeout") out.timeout = Number(args[++i]);
    else out.rest.push(args[i]);
  }
  return out;
}

const usage = (us = part?.words ?? "node quicksilver-machine.mjs") => `quicksilver-machine ${VERSION}: attach this machine to a Quicksilver forge.

  ${us} join <address> <code> [--name <name>] [--timeout <seconds>] [--service]
  ${us} run
  ${us} service [off]
  ${us} list
  ${us} forget <id>

The address and the code come from the Machines app ("Attach a machine"). \`service\` keeps \`run\` going as a service of this user, so the machine comes back after a restart, and
--service does that at once. Where the service is installed already, \`join\` gives it the new key. Only you
can use this machine from there until you share it in that app. What runs here runs as ${userInfo().username} and can
reach everything that user can.`;

/** What a person asks of this program. `as` is given where it is part of another one: `part` above. */
export async function main(args, as = null) {
  part = as;
  const [command, ...more] = args;
  const said = options(more);
  if (command === "join") {
    const [url, code] = said.rest;
    if (!url || !code) throw new Error(usage());
    let address;
    try { address = new URL(url).origin; } catch { throw new Error(`${url} is not an address. It starts with http:// or https://, as in the command from the Machines app.`); }
    if (!/^https?:/.test(url)) throw new Error(`${url} is not an address. It starts with http:// or https://, as in the command from the Machines app.`);
    const { code: once, host } = readCode(code);
    if (said.service && !serviceFile()) throw new Error(`This program does not know how to be a service on ${system()}. Leave out --service.`);
    // A code is good once, so the key it gives is kept the moment it is given.
    const config = { url: address, host, ...(await redeem(address, once)), ...(said.name ? { name: said.name } : {}), ...(said.timeout > 0 ? { timeout: said.timeout } : {}) };
    // The service works for every machine that is kept here, so it takes this one as well, and nothing runs twice.
    if (said.service || serviced()) {
      save(config);
      let runs = false;
      try { runs = await service(false); } catch (error) { if (said.service) throw error; console.error(error.message); }
      if (runs) return taken(config, "The service");
      if (said.service) return;
      // The service is installed and does not run now. This run does the work, and the service waits while it does.
    }
    const other = hold(config.host);
    save(config);
    if (other) {
      if (await taken(config, `The program that is running here already (process ${other.pid})`)) return;
    }
    return serve({ configs: [config], joined: (now) => {
      console.log(`Kept in ${fileOf(now.host)}. Next time: ${again("run")}`);
      if (serviceFile() && !existsSync(serviceFile().path)) console.log(`To have it come back after a restart of this machine: ${again("service")}`);
    } });
  }
  if (command === "run") {
    const all = saved();
    if (all.length === 0 && !said.service) throw new Error("Nothing was joined from here yet. Use `join` with the address and code from the Machines app.");
    return serve({ configs: all, service: said.service });
  }
  if (command === "service") return service(said.rest[0] === "off");
  if (command === "list") {
    for (const c of saved()) console.log(`${c.host}  ${c.title ?? "not joined yet"}  ${c.url}${c.needs ? `\n  ${c.needs}` : ""}`);
    return;
  }
  if (command === "forget") {
    if (!said.rest[0] || !existsSync(fileOf(said.rest[0]))) throw new Error("Say which, by the id that `list` shows.");
    rmSync(fileOf(said.rest[0]));
    return;
  }
  if (command && !/^(help|--help|-h)$/.test(command)) throw new Error(`There is no ${command} here.\n${usage()}`);
  console.log(usage());
}

/**
 * Wait until another run of the program has joined with what was just kept, and say so. True when there is nothing
 * left to do here, and false when that other run has ended and this one took the machine.
 */
async function taken(config, who) {
  for (let i = 0; i < 80; i++) {
    const now = read(fileOf(config.host));
    if (!now) throw new Error("This machine was removed from the forge. Attach it again from the Machines app.");
    if (now.needs) throw new Error(now.needs);
    if (now.title) {
      console.log(`\n${now.title}: joined ${now.url}. ${who} now runs it with this key: there is nothing to keep open here.\nIf it is new to the forge, you admit it in the Machines app.`);
      return true;
    }
    if (who !== "The service" && !hold(config.host)) return false;
    await sleep(500);
  }
  console.log(`${who} has the new key and has not joined with it yet. It keeps trying.`);
  return true;
}

/**
 * Work for these machines, each that no other run of the program works for. A machine whose key was changed by a
 * `join` meanwhile goes on with the new one. The service also takes up what is joined later, and what another run
 * lets go of, and waits when there is nothing.
 */
async function serve({ configs, service = false, joined = () => {} }) {
  console.log(`Commands run as ${userInfo().username} on ${hostname()} and can reach everything that user can.`);
  const at = new Map(); // machine id -> { machine, config }
  let stopping = null;
  const start = (config) => {
    const machine = startMachine(config, {
      joined: (now) => { delete now.needs; if (current(now)) save(now); joined(now); },
      // A key that is refused leaves what is kept as it is, with what the machine needs. It is tried again now and
      // then by the service, and at each `run`: a refusal may be a moment's.
      refused: (now, why) => { refusals.set(now.host, { key: now.key, at: Date.now() }); if (current(now)) save({ ...now, needs: why }); },
      renewed: (now, was) => { if (read(fileOf(now.host))?.key === was) save(now); },
      // A machine that was removed from its forge is forgotten here, so that `run` does not come back to it.
      removed: (gone) => { if (current(gone)) rmSync(fileOf(gone.host), { force: true }); },
    });
    at.set(config.host, { machine, config });
    machine.done.then(() => { if (at.get(config.host)?.machine === machine) { at.delete(config.host); letGo(config.host); } });
  };
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => {
    const handed = signal === "SIGTERM" && !service && serviced();
    if (handed && !stopping) console.log("The service goes on with this from now on.");
    stopping ??= Promise.all([...at.values()].map(({ machine }) => machine.stop({ quietly: handed }))).then(() => process.exit(0));
  });
  const refusals = new Map(); // machine id -> the key that Quicksilver did not take, and when it was tried
  const rests = (config) => refusals.get(config.host)?.key === config.key && Date.now() - refusals.get(config.host).at < 600_000;
  const told = new Set(); // the machines that were said to be another run's
  const take = (config) => {
    const by = hold(config.host, service);
    if (!by) { told.delete(config.host); return start(config); }
    if (!told.has(config.host)) console.log(`${config.title ?? config.host} is run here already (process ${by.pid}${by.service ? ", the service" : ""}).${service ? " Taking it up when that ends." : ""}`);
    told.add(config.host);
  };
  for (const config of configs) take(config);
  if (!service && at.size === 0) return;
  for (let waiting = false; !stopping;) {
    if (at.size === 0 && !service) process.exit(2);
    const all = saved();
    if (all.length === 0 && at.size === 0 && !waiting) console.log("Nothing is joined from here any more. Waiting for a `join`.");
    waiting = all.length === 0 && at.size === 0;
    for (const config of all) {
      const now = at.get(config.host);
      if (now && now.config.key !== config.key) {
        console.log(`${now.config.title}: a new command was used for it. Going on with that one's key.`);
        at.delete(config.host);
        await now.machine.stop({ quietly: true });
        if (!stopping) start(config);
      } else if (!now && service && !stopping && !rests(config)) take(config);
    }
    await sleep(1000);
  }
  await stopping;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exit(1); });
}
