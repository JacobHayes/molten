// What `status` and `doctor` look at.
import { accessSync, constants, existsSync, readdirSync, statfsSync, statSync } from "node:fs";
import { join } from "node:path";
import { agentsAt, alive, answers, COMMAND, forgesOf, KERNEL_PROGRAMS, kernelOf, lastStopped, leftBehind, quicksilverCommit, OUTBOUND, ownersOf, ownership, packagesBehind, release, root, runsOn, short } from "./install.mjs";
import { listed, wrongIn } from "./outbound.mjs";
import { lastLines, logNames, troubles } from "./logs.mjs";

/** The processes of a stack, what each listens on, and how to tell that it works. */
const PARTS = [
  { name: "gateway", offset: 0, look: (at) => answers(`${at.gateway}/healthz`) },
  { name: "node", offset: 1, look: (at) => answers(`${at.node}/healthz`) },
  // It hands this on to the connector behind it, so its answer is both of theirs.
  { name: "door", offset: 2, look: (at) => answers(`${at.mcp}/healthz`) },
  // The runner's gate knows no such page, and it is the runner that says so.
  { name: "runner", offset: 3, look: (at) => answers(`${at.runner}/`, (status) => status === 404) },
  { name: "mcp" },
  { name: "modules" },
  { name: "steward" },
  { name: "tender" },
];

const size = (path) => {
  const at = statSync(path, { throwIfNoEntry: false });
  if (!at) return 0;
  return at.isDirectory() ? readdirSync(path).reduce((sum, name) => sum + size(join(path, name)), 0) : at.size;
};
export const bytes = (n) => { for (const unit of ["B", "KB", "MB", "GB"]) { if (n < 1000) return `${n < 10 && unit !== "B" ? n.toFixed(1) : Math.round(n)} ${unit}`; n /= 1000; } return `${n.toFixed(1)} TB`; };

/** Everything `quicksilver server status` says, as data. */
export async function status(install) {
  const processes = await Promise.all(PARTS.filter((part) => !install.processes || install.processes[part.name]).map(async (part) => {
    const pid = install.processes?.[part.name] ?? null;
    const living = install.running && (pid === null ? null : alive(pid));
    // These listen nowhere that anybody knows: that they live is all there is to ask.
    const works = !install.running ? false : part.look ? await part.look(install.at) : living;
    return { name: part.name, pid, port: part.offset === undefined ? null : install.port + part.offset, answers: works };
  }));
  const { pinned, built } = kernelOf(install.root);
  const said = {
    running: install.running, from: install.from, data: install.data, checkout: install.root, url: install.url, gateway: install.at.gateway, agents: agentsAt(install),
    unit: install.unit?.name ?? null, started: install.started ?? null, pid: install.pid ?? null, processes,
    // `is` is this very command: a release that is newer than what runs is what a restart would bring.
    quicksilver: { running: install.commit ?? null, checkout: quicksilverCommit(install.root), version: install.version ?? null, is: release?.version ?? null },
    kernel: { running: install.kernel ?? null, built, pinned }, limits: (install.running && install.limits) || null, owners: null, why: null,
    // What the last start left at an older version, and why the last start ended if it did.
    behind: [], stopped: install.running ? null : lastStopped(install.data),
  };
  if (install.running) {
    try {
      const own = await ownership(install);
      said.owners = await ownersOf(install, own);
      said.behind = Object.entries(own.behind ?? {}).map(([app, { version, why }]) => ({ app, version, why }));
    } catch (error) { said.why = error.message; }
  }
  return said;
}

const commit = (id) => (id ? `${id.slice(0, 12)}${id.endsWith("+") ? " with changes" : ""}` : "unknown");
/** An app that did not take its next version, in words. */
const stayed = ({ app, version, why }) => `${app} was refused its next version and stays on version ${version}: ${why}`;
const endedWith = ({ at, version, why }) => `the last start${version ? `, of ${version},` : ""} ended at ${new Date(at).toLocaleString()}: ${why}`;
/** One commit, or what runs and what there is when they differ. */
const against = (running, there, what) => (running && there && running !== there ? `${commit(running)}   (${what}: ${commit(there)})` : commit(running ?? there));

export function statusLines(said) {
  const line = (name, value) => `${name.padEnd(9)} ${value}`;
  return [
    line("Quicksilver", said.running ? `runs${said.unit ? `, as the service ${said.unit}` : ""}${said.started ? `, since ${new Date(said.started).toLocaleString()}` : ""}` : "is not running"),
    ...(said.stopped ? [line("stopped", endedWith(said.stopped))] : []),
    line("address", said.url),
    line("agents", said.agents),
    line("data", short(said.data)),
    ...((said.running && said.quicksilver.version) || said.quicksilver.is ? [line("version", `${said.running ? said.quicksilver.version ?? "source" : said.quicksilver.is}${said.quicksilver.is && said.running && said.quicksilver.is !== said.quicksilver.version ? `   (this command is ${said.quicksilver.is})` : ""}`)] : []),
    line("code", `${short(said.checkout)}   ${against(said.quicksilver.running, said.quicksilver.checkout, "the checkout is at")}`),
    line("kernel", against(said.kernel.running ?? said.kernel.built, said.kernel.pinned, "this code names")),
    ...(said.limits ? [line("runs", `${said.limits.runs} at once, ${said.limits.forge} of them in one forge and ${said.limits.person} for one person`)] : []),
    ...(said.running ? [line("owners", !said.owners ? `not read: ${said.why}` : said.owners.length ? said.owners.map(({ id, name }) => `${name ?? "somebody without a name"} (${id})`).join(", ") : "nobody yet: `quicksilver sign-in owner-link` prints the link")] : []),
    ...said.behind.map((one) => line("BEHIND", stayed(one))),
    ...(said.running ? ["", ...said.processes.map((p) => `  ${p.name.padEnd(8)} ${String(p.port ?? "").padEnd(6)} ${p.pid ? `pid ${p.pid}`.padEnd(12) : "".padEnd(12)} ${p.answers === null ? "unknown" : p.answers ? p.port ? "answers" : "lives" : "DOES NOT ANSWER"}`)] : []),
  ];
}

/** Everything `quicksilver server doctor` looks at: `{ state: "ok" | "warn" | "fail", what, say, fix? }`, one after another. */
export async function doctor(install, { inUse }) {
  const found = [];
  const add = (state, what, say, fix) => found.push({ state, what, say, ...(state === "ok" || !fix ? {} : { fix }) });
  const check = (good, what, yes, no, fix, bad = "fail") => add(good ? "ok" : bad, what, good ? yes : no, fix);

  if (release) add("ok", "version", `${release.version}, for ${release.platform}`);
  else {
    const [major] = process.versions.node.split(".").map(Number);
    check(major >= 24, "node.js", `version ${process.versions.node}`, `version ${process.versions.node} is too old`, "install Node 24 or newer");
    const packages = existsSync(join(root, "node_modules/esbuild")) && existsSync(join(root, "node_modules/mermaid"));
    if (!packages) add("fail", "packages", "are not installed", "quicksilver setup");
    else check(!packagesBehind(), "packages", "as package-lock.json has them", "may not be what package-lock.json says: `quicksilver setup` did not install them", "quicksilver setup", "warn");
  }

  const { pinned, built, bin } = kernelOf(existsSync(install.root) ? install.root : root); // a release's own folder may have been cleaned away
  const missing = bin ? KERNEL_PROGRAMS.filter((name) => { try { accessSync(join(bin, name), constants.X_OK); return false; } catch { return true; } }) : KERNEL_PROGRAMS;
  if (!built) add("fail", "kernel", release ? "this quicksilver has no server for this system. It can be a machine" : "is not built", release ? undefined : "quicksilver kernel build");
  else if (missing.length) add("fail", "kernel", `${missing.join(", ")} of ${commit(built)} cannot be run`, "quicksilver kernel build");
  else if (built !== pinned) add("warn", "kernel", `${commit(built)} is built, and this code names ${commit(pinned)}`, "quicksilver kernel build, then start Quicksilver again");
  else if (install.running && install.kernel && install.kernel !== built) add("warn", "kernel", `${commit(install.kernel)} runs, and ${commit(built)} is built`, "start Quicksilver again");
  else add("ok", "kernel", commit(built));
  if (install.running && install.commit && install.commit !== quicksilverCommit(install.root)) add("warn", "code", `${commit(install.commit)} runs, and the checkout is at ${commit(quicksilverCommit(install.root))}`, "start Quicksilver again to run what is there");

  if (!existsSync(install.data)) add("warn", "data", `${short(install.data)} is not there yet`, "quicksilver serve makes it");
  else {
    let writable = true;
    try { for (const dir of [install.data, join(install.data, "sql")]) if (existsSync(dir)) accessSync(dir, constants.R_OK | constants.W_OK | constants.X_OK); } catch { writable = false; }
    check(writable, "data", `${short(install.data)}, ${bytes(size(join(install.data, "sql")))} of records${existsSync(join(install.data, "logs")) ? `, ${bytes(size(join(install.data, "logs")))} of logs` : ""}`, `${short(install.data)} cannot be written by this user`, `run this as the user Quicksilver runs as, or give that user the folder`);
    const open = ["gateway.key", "vault.key", "door.key"].filter((name) => { const at = statSync(join(install.data, name), { throwIfNoEntry: false }); return at && at.mode & 0o077; });
    if (open.length) add("warn", "keys", `others on this machine can read ${open.join(", ")}`, `chmod 600 ${open.map((name) => join(install.data, name)).join(" ")}`);
    if (built && !missing.length) {
      const wrong = wrongIn(install.data);
      const more = listed(install.data).length;
      check(!wrong, "outbound", more ? `apps reach the public internet and ${more} listed address${more === 1 ? "" : "es"}` : "apps reach the public internet alone", `the list of private addresses cannot be read: ${wrong}`, `mend ${join(install.data, OUTBOUND)}: Quicksilver does not start with it`);
    }
    const disk = statfsSync(install.data);
    const free = disk.bavail * disk.bsize;
    add(free < 200e6 ? "fail" : free < 2e9 ? "warn" : "ok", "disk", `${bytes(free)} free`, "make room: the node refuses every change once the disk is full");
  }

  if (!install.running) {
    const taken = [], stopped = lastStopped(install.data);
    for (let port = install.port; port < install.port + 4; port++) if (await inUse(port, "127.0.0.1")) taken.push(port);
    const left = await runsOn(install.data);
    if (left && leftBehind(left)) add("fail", "quicksilver", "was killed, and its processes still run", `${leftBehind(left)}, and start Quicksilver again`);
    else if (taken.length) add("fail", "ports", `Quicksilver is not running, and something else listens on ${taken.join(", ")}`, "stop that, or start on other ports with --port");
    else add("fail", "quicksilver", stopped ? `is not running: ${endedWith(stopped)}` : "is not running", install.unit ? `systemctl ${install.unit.user ? "--user " : ""}start ${install.unit.name}` : `${COMMAND} serve`);
  } else {
    const now = await status(install);
    for (const p of now.processes) {
      const where = [p.port && `port ${p.port}`, p.pid && `pid ${p.pid}`].filter(Boolean).join(", ");
      if (p.answers === null) add("warn", p.name, "was started by an older Quicksilver, which did not note its processes", "start Quicksilver again");
      else check(p.answers, p.name, where, `does not answer (${where})`, "read `quicksilver server logs`, and start Quicksilver again");
    }
    if (now.owners) check(now.owners.length, "owners", now.owners.map(({ id, name }) => name ?? id).join(", "), "nobody owns this server yet", "quicksilver sign-in owner-link", "warn");
    else add("fail", "records", now.why);
    if (now.behind.length) found.push({ state: "fail", what: "apps", say: "were refused the version that came with this Quicksilver, and work on as they were", lines: now.behind.map(stayed), fix: "a release that they take brings them along. Report these lines to the Quicksilver project" });
    else if (now.owners) add("ok", "apps", "none was refused its next version");
    if (now.owners) {
      const forges = await forgesOf(install).catch(() => null);
      check(forges, "forges", forges?.map(({ id, apps }) => `${id} with ${apps.length} app${apps.length === 1 ? "" : "s"}`).join(", ") || "none yet", "could not be read", "read `quicksilver server logs node`");
    }
    if (install.url !== install.at.gateway) {
      const public_ = await answers(`${install.url}/apps/quicksilver/ui/`, (code) => code === 200, 8000);
      check(public_, "address", install.url, `${install.url} does not give Quicksilver's page from this machine`, "look at the proxy in front of it, or QUICKSILVER_URL if that is not the address", "warn");
      const agents = agentsAt(install);
      check(install.mcp || new URL(agents).hostname === new URL(install.url).hostname, "agents", agents, `agents from outside are told ${agents}, which is not at ${new URL(install.url).hostname}`, "give port+2, where agents come in, an https name of its own in the proxy, and name it in QUICKSILVER_MCP_URL", "warn");
    }
  }

  const names = logNames(install);
  const said = install.logs === "inherit" && !names.length ? [["", lastLines(install, null, { fresh: true })]] : names.map((name) => [name, lastLines(install, name, { fresh: true })]);
  const bad = said.flatMap(([name, lines]) => troubles(lines).slice(-3).map((line) => `${name ? `${name}: ` : ""}${line.length > 300 ? `${line.slice(0, 299)}…` : line}`));
  if (bad.length) found.push({ state: "warn", what: "logs", say: "have trouble in them since the last start", lines: bad, fix: "`quicksilver server logs <name>` has the rest" });
  else add("ok", "logs", "no trouble since the last start");
  return found;
}

export const doctorLines = (found) => found.flatMap(({ state, what, say, lines = [], fix }) => [
  `${{ ok: "ok  ", warn: "note", fail: "FAIL" }[state]}  ${what.padEnd(9)} ${say}`, ...lines.map((line) => `        ${line}`), ...(fix ? [`      > ${fix}`] : []),
]);
