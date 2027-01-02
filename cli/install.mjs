// Which Quicksilver a command is about, and the few ways every command has of talking to it.
//
// A start writes down where it runs, twice: in `running.json` beside its records, and in this checkout's
// `.quicksilver/running.json`, which lists every data folder that was started from here. So a command finds the install
// by itself, and none has to be told the data folder and the port of a Quicksilver that a service runs.
//
// All of this is the same in a released binary (`release/`), where "this checkout" is the folder it unpacked itself
// into. `release` says that it is one. Its list is this user's, whichever version of the binary wrote it, and its
// records are where a service of this user keeps them.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { OWN_AT_NODE, SYSTEM_TENANT } from "../system/address.mjs";

/** The checkout this file is in, whose code every command runs. */
export const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const ISSUER = "quicksilver";
export const AUDIENCE = "records";
export const DEFAULT_PORT = 18030;
/** The systemd user unit that `deploy/quicksilver.service` is. */
export const UNIT = "quicksilver";
/** The programs a kernel build has. */
export const KERNEL_PROGRAMS = ["temper-blood", "temper-blood-gateway", "unikon-mcp-blood"];

/** The file in the data folder that says what may be reached besides the public internet: `cli/outbound.mjs`. */
export const OUTBOUND = "outbound-allow";

/** What a person did or has to do, said without a stack trace. */
export class Trouble extends Error {}

export const json = (path) => { try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; } };
const text = (path) => { try { return readFileSync(path, "utf8").trim(); } catch { return null; } };

/** What a released binary is: `{ version, quicksilver, kernel, node, platform, server }`. Null in a checkout. */
export const release = json(join(root, "release.json"));
/** Where a start keeps its records when nobody says. */
export const defaultData = (at = root) => (json(join(at, "release.json")) ? join(homedir(), ".local/share/quicksilver") : join(at, ".quicksilver/data"));
/** How a person calls this command. */
export const COMMAND = release ? basename(process.execPath) : "quicksilver";

// ---- What is installed

/** The kernel commit this checkout is meant to run, and the one it was last built at: `{ pinned, built, bin }`. */
export function kernelOf(at = root) {
  const pinned = text(join(at, "scripts/kernel.commit"));
  const built = text(join(at, ".quicksilver/kernel/current"));
  return { pinned, built, bin: built && join(at, ".quicksilver/kernel", built, "bin") };
}

/** The kernel that was built last: its commit and where its programs are. */
export function kernel() {
  const { built, bin } = kernelOf();
  if (!built) throw new Trouble(release ? `this quicksilver (${release.platform}) can attach a machine to a forge, and has no server for this system` : "no kernel is built: run `quicksilver setup`");
  return { commit: built, bin };
}

/** The commit of the code in a checkout, with a `+` if files in it were changed. Null where git cannot say. */
export function quicksilverCommit(at = root) {
  const released = json(join(at, "release.json"));
  if (released) return released.quicksilver;
  const git = (...args) => execFileSync("git", ["-C", at, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try { return `${git("rev-parse", "HEAD")}${git("status", "--porcelain", "--untracked-files=no") ? "+" : ""}`; } catch { return null; }
}

/** What every checkout of this user shares, so that a new one is ready in seconds: packages by lock file, kernels by commit. */
export const SHARED = process.env.QUICKSILVER_SHARED ?? join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "quicksilver-dev");
const lockOf = (at) => { const lock = text(join(at, "package-lock.json")); return lock && createHash("sha256").update(lock).digest("hex"); };
/** Whether `node_modules` is not what `package-lock.json` says, as far as `installPackages` noted. */
export const packagesBehind = (at = root) => text(join(at, "node_modules/.quicksilver-lock")) !== lockOf(at);

/**
 * Have `node_modules` be what `package-lock.json` says: a link to a folder that every checkout with the same lock file
 * has. Nothing in there can be written, so an `npm ci` in one checkout fails instead of taking it from the others.
 * `install(folder)` runs `npm ci` in a folder.
 */
export function installPackages(install, at = root) {
  const modules = join(at, "node_modules");
  const lock = lockOf(at);
  const kept = join(SHARED, "packages", `${lock.slice(0, 16)}-${process.platform}-${process.arch}`);
  if (!existsSync(join(kept, "node_modules/.quicksilver-lock"))) {
    mkdirSync(join(SHARED, "packages"), { recursive: true });
    const made = mkdtempSync(`${kept}-`);
    for (const name of ["package.json", "package-lock.json"]) cpSync(join(at, name), join(made, name));
    install(made);
    writeFileSync(join(made, "node_modules/.quicksilver-lock"), `${lock}\n`);
    execFileSync("chmod", ["-R", "a-w", join(made, "node_modules")]);
    // Another checkout may have come first, and then its folder is as good.
    try { renameSync(made, kept); } catch { execFileSync("chmod", ["-R", "u+w", made]); rmSync(made, { recursive: true }); }
  }
  rmSync(modules, { recursive: true, force: true }); // of a link, the link
  utimesSync(kept, new Date(), new Date());
  for (const name of readdirSync(join(SHARED, "packages"))) {
    const old = join(SHARED, "packages", name);
    // What no checkout linked to in two months. One that still has the link gets a new folder from its next setup.
    if (Date.now() - statSync(old).mtimeMs > 60 * 86_400_000) { execFileSync("chmod", ["-R", "u+w", old]); rmSync(old, { recursive: true, force: true }); }
  }
  symlinkSync(join(kept, "node_modules"), modules);
}

/** Where a program is on a PATH, or null. */
export const which = (name, path = process.env.PATH ?? "") => path.split(delimiter).map((dir) => join(dir || ".", name)).find((file) => existsSync(file)) ?? null;

// ---- What runs

export const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; } };

/** Whether something answers a GET at an address the way it should. */
export const answers = async (url, right = (status) => status === 200, ms = 3000) => {
  try { return right((await fetch(url, { signal: AbortSignal.timeout(ms), redirect: "manual" })).status); } catch { return false; }
};

/**
 * Whether the node is at a port. It does one thing at a time, and on a slow disk that can take seconds, in which it takes
 * connections and says nothing. So whoever is silent is there, and only who refuses, or says something else, is not.
 */
const nodeAt = async (port) => {
  try { return (await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(3000), redirect: "manual" })).status === 200; } catch (error) { return error.name === "TimeoutError"; }
};

const checkoutList = (at) => (json(join(at, "release.json")) ? join(process.env.XDG_STATE_HOME ?? join(homedir(), ".local/state"), "quicksilver/running.json") : join(at, ".quicksilver/running.json"));
const put = (path, value) => { writeFileSync(`${path}.new`, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 }); renameSync(`${path}.new`, path); };
/** What was started from a checkout, last first. */
function startedFrom(at) {
  const all = json(checkoutList(at))?.installs ?? [];
  // The list may be gone, or a service with another home wrote it. What is in the usual place says so itself.
  const usual = defaultData(at);
  if (existsSync(join(usual, "running.json")) && !all.some((one) => one.data === usual)) all.push({ data: usual });
  return all.map((one) => ({ ...one, ...json(join(one.data, "running.json")) })).filter((one) => existsSync(one.data));
}

/** Write down where a Quicksilver that just started is. */
export function noteRunning(record, at = root) {
  put(join(record.data, "running.json"), record);
  rmSync(join(record.data, "stopped.json"), { force: true });
  mkdirSync(dirname(checkoutList(at)), { recursive: true });
  const others = startedFrom(at).filter((one) => one.data !== record.data).map(({ data, port, url }) => ({ data, port, url }));
  put(checkoutList(at), { installs: [{ data: record.data, port: record.port, url: record.url }, ...others] });
}

/** Write down why a start did not get through, for `status` and `doctor`. Its own output may be in a journal that nobody reads. */
export function noteStopped(data, why) {
  if (existsSync(data)) put(join(data, "stopped.json"), { at: new Date().toISOString(), version: release?.version ?? null, why });
}
/** That of the last start, or null if it got through. */
export const lastStopped = (data) => json(join(data, "stopped.json"));

/** The Quicksilver that has a data folder open right now, as its start noted it, or null. Two on one folder would each write over the other. */
export async function runsOn(data) {
  const one = json(join(resolve(data), "running.json"));
  // Its processes may outlive the start that was killed, and it is the node that has the records open.
  return one && alive(one.processes?.node ?? one.pid) && await nodeAt(one.port + 1) ? one : null;
}

/** What a start that was killed left running, as the line that ends it. Null while the start itself lives. */
export const leftBehind = (one) => (alive(one.pid) ? null : `kill ${Object.values(one.processes).filter(alive).join(" ")}`);

/** A port that somebody named. Four in a row are taken from it. */
export function portOf(said) {
  const port = Number(said);
  if (!Number.isInteger(port) || port < 1 || port > 65532) throw new Trouble(`${said} is no port to start at. Name one from 1 to 65532`);
  return port;
}

/** The unit that systemd started this very process for: `{ name, user }`, or null. A shell inside some service is none. */
export function unitOfThis(env = process.env, cgroup = text("/proc/self/cgroup")) {
  if (Number(env.SYSTEMD_EXEC_PID) !== process.pid) return null;
  const path = cgroup?.split("\n").at(-1) ?? "";
  const name = /\/([^/]+)\.service$/.exec(path)?.[1];
  return name ? { name, user: path.includes("/user@") } : null;
}

/** The environment that finds the user's own systemd from a shell that was not logged in through it. */
export const userSystemd = () => ({ ...process.env, XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.() ?? 0}` });

/** What the service of this user says about its Quicksilver, whether it runs or not. Null if there is no such unit. */
export function serviceInstall(unit = UNIT) {
  let said;
  try { said = execFileSync("systemctl", ["--user", "show", unit, "-p", "LoadState,FragmentPath,Environment,WorkingDirectory,MainPID"], { env: userSystemd(), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch { return null; }
  const of = Object.fromEntries(said.split("\n").filter(Boolean).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
  if (of.LoadState !== "loaded") return null;
  // systemd answers for the user whatever HOME says. With another home, as a check that starts from nothing has, the
  // service of this one is somebody else's.
  if (relative(homedir(), of.FragmentPath).startsWith("..")) return null;
  const env = Object.fromEntries((of.Environment.match(/"(?:[^"\\]|\\.)*"|\S+/g) ?? []).map((one) => one.replace(/^"|"$/g, "")).map((one) => [one.slice(0, one.indexOf("=")), one.slice(one.indexOf("=") + 1)]));
  const at = of.WorkingDirectory || root;
  const data = env.QUICKSILVER_DATA ?? join(at, ".quicksilver/data");
  if (!existsSync(data)) return null;
  return {
    data, root: at, port: Number(env.QUICKSILVER_PORT ?? DEFAULT_PORT), listen: env.QUICKSILVER_LISTEN, url: env.QUICKSILVER_URL, mcp: env.QUICKSILVER_MCP_URL, logs: env.QUICKSILVER_LOGS,
    unit: { name: unit, user: true }, ...(Number(of.MainPID) ? { pid: Number(of.MainPID) } : {}), ...json(join(data, "running.json")),
  };
}

const runs = async (one) => (one.pid ? alive(one.pid) : true) && nodeAt(one.port + 1);

/**
 * The install a command is about, with `running` and `from`, which says how it was found. What is named goes first
 * (`--data`, `--port`, then `QUICKSILVER_DATA`, `QUICKSILVER_PORT`); then what runs, started from this checkout or by
 * the service; then what ran last. Two that run from one checkout are not guessed between.
 *
 * `found` says that nobody named it, which a command that acts on it says first (`agreed` in main.mjs). A checkout's
 * own data, in its `.quicksilver`, counts as named by calling the command there.
 */
export async function findInstall({ data, port, env = process.env, at = root, service = serviceInstall } = {}) {
  data ??= env.QUICKSILVER_DATA;
  port ??= env.QUICKSILVER_PORT;
  if (port !== undefined) port = portOf(port);
  const full = async (one, from) => {
    const base = { listen: "127.0.0.1", root: at, ...one, data: resolve(one.data), port: Number(one.port ?? DEFAULT_PORT), from };
    base.found = !data && (Boolean(json(join(at, "release.json"))) || !`${base.data}/`.startsWith(`${join(at, ".quicksilver")}/`));
    const host = base.listen === "0.0.0.0" ? "127.0.0.1" : base.listen;
    base.at = { gateway: `http://${host}:${base.port}`, node: `http://127.0.0.1:${base.port + 1}`, mcp: `http://${host}:${base.port + 2}`, runner: `http://127.0.0.1:${base.port + 3}` };
    base.running = await runs(base);
    base.url = (from === "named" ? env.QUICKSILVER_URL : undefined) ?? base.url ?? base.at.gateway;
    return base;
  };
  if (data) {
    const known = json(join(resolve(data), "running.json")) ?? {};
    // A port that is named too is another start than the one that was noted, unless it is the same.
    const same = port === undefined || Number(port) === known.port;
    return full({ ...(same ? known : {}), data, port: port ?? known.port }, "named");
  }
  const own = await Promise.all(startedFrom(at).map((one) => full(one, "checkout")));
  if (port) return own.find((one) => one.port === Number(port)) ?? full({ data: defaultData(at), port }, "named");
  const up = own.filter((one) => one.running);
  if (up.length > 1) throw new Trouble(`more than one Quicksilver runs from this checkout. Say which with --data:\n${up.map((one) => `  --data ${one.data}   (port ${one.port})`).join("\n")}`);
  if (up.length === 1) return up[0];
  const served = service();
  const other = served && await full(served, "service");
  if (other?.running) return other;
  return own[0] ?? other ?? full({ data: defaultData(at) }, "default");
}

/**
 * The address that agents from outside come to. What QUICKSILVER_MCP_URL says, or else the door's own port at the
 * name in QUICKSILVER_URL, where that name leads to this machine by itself: nothing but a proxy can be behind another
 * port.
 */
export function agentsAt({ port, listen = "127.0.0.1", url, mcp }) {
  if (mcp) return mcp;
  const open = url && URL.canParse(url) ? new URL(url) : null;
  const direct = open && (listen === "0.0.0.0" || (open.protocol === "http:" && Number(open.port || 80) === port));
  return `http://${direct ? open.hostname : listen === "0.0.0.0" ? "127.0.0.1" : listen}:${port + 2}/mcp`;
}

// ---- Talking to it

/**
 * A token signed with a gateway's key. Whoever holds the key may say anything, so this stays on this machine. It is of
 * one tenant: a forge, or, if none is named, the one of what the install has for everyone. Its roles count there alone,
 * and those of the node's installers (scripts/dev.mjs) in every forge.
 */
export function mint(key, { subject, tenant = SYSTEM_TENANT, roles = [], agent, agentKind, audience = AUDIENCE, ttl = 300 }) {
  const args = ["token", "--issuer", ISSUER, "--audience", audience, "--subject", subject, "--tenant", tenant, "--ttl-secs", String(ttl)];
  for (const role of roles) args.push("--role", role);
  if (agent) args.push("--agent", agent);
  if (agentKind) args.push("--agent-kind", agentKind);
  return execFileSync(join(kernel().bin, "temper-blood-gateway"), args, { env: { ...process.env, TEMPER_GATEWAY_KEY_HEX: key }, encoding: "utf8" }).trim();
}

/** The key an install signs tokens with, read from its data. */
export function keyOf(install) {
  const key = text(join(install.data, "gateway.key"));
  if (!key) throw new Trouble(`no Quicksilver has run on ${install.data}. Start it first (\`quicksilver serve\`), or name its data folder with --data`);
  return key;
}

export async function call(base, token, method, path, body) {
  const headers = { Authorization: `Bearer ${token}` };
  if (method === "POST") headers["Idempotency-Key"] = randomBytes(12).toString("hex");
  const answer = await fetch(`${base}${path}`, { method, headers, body: typeof body === "string" ? body : body && JSON.stringify(body) });
  return { status: answer.status, body: await answer.json().catch(() => null) };
}

/** The record of who owns an install that runs: `{ status, owners, setup_code }`, with the token it was read with. */
export async function ownership(install) {
  const system = mint(keyOf(install), { subject: "quicksilver-setup", roles: ["system"], ttl: 60 });
  const said = await call(install.at.node, system, "GET", `${OWN_AT_NODE}/Install('main')`).catch(() => null);
  if (!said) throw new Trouble(`Quicksilver is not running at ${install.at.node}, where ${install.data} was last served. Start it first (\`quicksilver serve\`)`);
  if (said.status === 401) throw new Trouble(`what runs at ${install.at.node} is not the Quicksilver of ${install.data}. Name the data folder of the one you mean with --data`);
  if (said.status !== 200) throw new Trouble(`the install was not read: ${said.body?.why ?? said.status}`);
  return { ...said.body.fields, system };
}

/** Every record of a type that whoever runs the server may read, of an install that runs: rows `{ id, fields }`. */
export async function rowsOf(install, record) {
  const system = mint(keyOf(install), { subject: "quicksilver-setup", roles: ["system"], ttl: 60 }), rows = [];
  for (let page = "?$top=500"; page;) {
    const said = await call(install.at.node, system, "GET", `${OWN_AT_NODE}/tdata/${record}${page}`);
    if (said.status !== 200) throw new Trouble(`the records of ${record} were not read: ${said.body?.why ?? said.status}`);
    rows.push(...said.body.rows);
    page = said.body.next ? `${said.body.next}&$top=500` : null;
  }
  return rows;
}

/** The forges of an install that runs: `[{ id, title, names, apps }]`. */
export const forgesOf = async (install) => (await rowsOf(install, "Forge")).filter(({ fields }) => fields.status === "Open").map(({ id, fields: { title, names, apps } }) => ({ id, title, names, apps }));

/** What a person is called in the forges they are in, or null. */
export const nameOf = async (install, who) => (await forgesOf(install).catch(() => [])).map((forge) => forge.names[who]).find(Boolean) ?? null;

/** The owners of an install that runs, by what they are called there: `[{ id, name }]`. */
export async function ownersOf(install, { owners = [] }) {
  const forges = await forgesOf(install).catch(() => []);
  return owners.map((id) => ({ id, name: forges.map((forge) => forge.names[id]).find(Boolean) ?? null }));
}

/**
 * The one owner that a command is about: whoever `said` names, or the only one. With several it has to be said, since
 * what is done for one of them (a link that signs in as them) is not for another.
 */
export async function oneOwner(install, own, said, how) {
  const all = await ownersOf(install, own);
  const list = all.map(({ id, name }) => `${name ?? "somebody who has no forge here yet"} (${id})`).join(", ");
  const found = said === undefined ? all : all.filter(({ id, name }) => id === said || name?.toLowerCase() === said.toLowerCase());
  if (found.length === 0) throw new Trouble(`${said} is no owner of this server. These are: ${list}`);
  if (found.length > 1) throw new Trouble(`this server has several owners${said === undefined ? "" : ` called ${said}`}: ${list}. ${how}`);
  return found[0];
}

/** Rows of cells as lines, each column as wide as its widest cell. */
export function table(rows) {
  const wide = rows[0].map((_, at) => Math.max(...rows.map((row) => String(row[at]).length)));
  return rows.map((row) => row.map((cell, at) => String(cell).padEnd(wide[at])).join("  ").trimEnd());
}

/** A path as a person reads it. */
export const short = (path) => (path.startsWith(`${homedir()}/`) ? `~${path.slice(homedir().length)}` : path);
