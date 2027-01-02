// The `quicksilver` command. Each command is a few lines here and its work beside it.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { bytes, doctor, doctorLines, status, statusLines } from "./checks.mjs";
import {
  agentsAt, call, COMMAND, DEFAULT_PORT, defaultData, findInstall, forgesOf, installPackages, KERNEL_PROGRAMS, kernelOf, keyOf, leftBehind, mint, quicksilverCommit, noteRunning, noteStopped, oneOwner, ownership, packagesBehind, portOf, release, root, runsOn, short, Trouble, unitOfThis,
} from "./install.mjs";
import { showLogs } from "./logs.mjs";
import { OWN_AT_NODE } from "../system/address.mjs";

const say = (line = "") => console.log(line);

/**
 * The install a command acts on. One that nobody named is said first, on stderr. What lets somebody in, or copies the
 * keys, is only done to it with a yes (`what` says what that is): a command that is only tried would otherwise do it to
 * whatever Quicksilver happens to run on the machine.
 */
async function agreed(options, what) {
  const install = await findInstall(options);
  if (!install.found) return install;
  console.error(`quicksilver: this is about ${install.url}, with its records in ${short(install.data)}`);
  if (!what || options.yes) return install;
  const other = "Say --yes, or name it with --data";
  if (!process.stdin.isTTY) throw new Trouble(`nobody said which Quicksilver ${what}. ${other}`);
  const ask = createInterface({ input: process.stdin, output: process.stderr });
  const said = await ask.question(`${what[0].toUpperCase()}${what.slice(1)}. Go on? [y/N] `).finally(() => ask.close());
  if (!/^y(es)?$/i.test(said.trim())) throw new Trouble(`nothing was done. ${other}`);
  return install;
}

/** Commands that take their own words and options. Each is `cli/<name>.mjs`, which exports a function of that name. */
const OWN = {
  machine: { what: "attach this machine to a forge: `quicksilver machine` says how", alone: true },
  // `alone` is not set, so it is handed `{ install }`, the Quicksilver it is about.
  feedback: { what: "read what people said of this Quicksilver, and say what came of it" },
};
const own = (name) => (Object.hasOwn(OWN, name) && existsSync(join(root, "cli", `${name}.mjs`)) ? OWN[name] : null);

const line = (name, what) => `  ${name.padEnd(22)} ${what}`;
const HELP = () => [
  "quicksilver <command>", "",
  line("serve", "run Quicksilver until it is stopped (`start` is the same)"),
  line("status", "what runs, where, from which code, and who owns it"),
  line("doctor", "look for what is wrong, and say what to do about it"),
  line("apps", "every forge and its apps: what each was made from, who it is open to, and whether its rules"),
  line("", "are read the newest way or still an older one"),
  line("people", "everybody on the server: their forges and roles, the apps they are a guest of, who owns the"),
  line("", "server, and how each can sign in again"),
  line("owner-link [name]", "print a link that signs one browser in as an owner, once and within ten minutes. The name"),
  line("", "says which, on a server with several"),
  line("sign-in", "how people sign in besides with a link, and `sign-in passkeys on|off` and"),
  line("", "`sign-in tailscale on|off` to change it. --proxy <address> trusts what a proxy says of"),
  line("", "somebody, --direct asks Tailscale itself, --owner <login> says whose this server is,"),
  line("", "or makes whoever signs in with that login an owner of it too"),
  line("sign-up [<number>]", "how many more people may sign up, each with one forge of their own. 0 closes it"),
  line("logs [name]", "what the processes said. -f follows, -n <lines> says how many"),
  line("backup <folder>", "copy the records and keys into a new folder, while Quicksilver runs or not"),
  line("rehearse", "start this code on a copy of the records, on spare ports, and say what is refused."),
  line("", "--keep leaves the copy there"),
  line("service", "keep Quicksilver running as a service of this user. --print only shows what is written,"),
  line("", "--force replaces one that is there"),
  line("outbound", "which private addresses apps and model connections may reach: none, unless listed."),
  line("", "add <address> and remove <address> change it at once, --forge <id> for one forge alone"),
  line("token --forge <id>", "print a token, good for an hour, for an agent of your own that builds apps in that forge"),
  ...Object.entries(OWN).filter(([name]) => own(name)).map(([name, { what }]) => line(name, what)),
  ...(release ? [line("install", "put this file at ~/.local/bin/quicksilver. --to <folder> names another")] : [
    line("setup", "what an upgrade needs before a start: the packages and the kernel, if either is behind"),
    line("kernel [build|bump]", "which kernel this code names and has; build it; or move to the newest of its branch"),
  ]),
  line("version", "which Quicksilver and which kernel this is. --short is the version alone"),
  "", "Every command finds the Quicksilver that runs by itself. These name another:",
  line("--data <folder>", "where its records are (or QUICKSILVER_DATA)"),
  line("--port <port>", "its first port (or QUICKSILVER_PORT)"),
  line("--json", "for status, doctor, apps, people, rehearse, outbound and version: the same as JSON"),
  line("--yes", "for owner-link, sign-in, sign-up, token, outbound, backup and rehearse --keep: do it to the one that was found, without asking"),
  "", "What `quicksilver serve` reads from the environment:",
  line("QUICKSILVER_URL", "the address people open, which every link starts with"),
  line("QUICKSILVER_LISTEN", "the address to listen on: 127.0.0.1, or 0.0.0.0 for other machines to reach it"),
  `The rest is listed at the top of ${release ? "https://github.com/JacobHayes/quicksilver/blob/main/scripts/dev.mjs" : "scripts/dev.mjs"}.`,
].join("\n");

const OPTIONS = {
  data: { type: "string" }, port: { type: "string" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" },
  follow: { type: "boolean", short: "f" }, lines: { type: "string", short: "n" }, keep: { type: "boolean" }, print: { type: "boolean" }, force: { type: "boolean" },
  to: { type: "string" }, forge: { type: "string" }, yes: { type: "boolean", short: "y" }, short: { type: "boolean" }, version: { type: "boolean" },
  proxy: { type: "string", multiple: true }, direct: { type: "boolean" }, owner: { type: "string" },
};

/** Run a program with this terminal, and say so when it fails. */
function ran(command, args, options = {}) {
  const done = spawnSync(command, args, { cwd: root, stdio: "inherit", ...options });
  if (done.error) throw new Trouble(`${command} could not be run: ${done.error.message}`);
  if (done.status !== 0) throw new Trouble(`${command} ${args.join(" ")} failed (${done.status ?? done.signal})`);
}

const COMMANDS = {
  serve: (options) => COMMANDS.start(options),

  async start({ data, port }) {
    const { startStack } = await import("../scripts/dev.mjs");
    const { pinned, built } = kernelOf();
    if (built && built !== pinned && !process.env.QUICKSILVER_KERNEL_COMMIT) console.error(`quicksilver: the kernel that is built is ${built.slice(0, 12)}, and this code names ${pinned?.slice(0, 12)}. \`quicksilver setup\` builds that one`);
    const dataDir = resolve(data ?? process.env.QUICKSILVER_DATA ?? defaultData());
    const first = portOf(port ?? process.env.QUICKSILVER_PORT ?? DEFAULT_PORT);
    const there = await runsOn(dataDir);
    if (there && leftBehind(there)) throw new Trouble(`the last start on ${short(dataDir)} was killed, and its processes still run. End them first:  ${leftBehind(there)}`);
    if (there) throw new Trouble(`Quicksilver runs on ${short(dataDir)} already, at ${there.url ?? `http://${there.listen === "0.0.0.0" ? "127.0.0.1" : there.listen}:${there.port}`} (\`quicksilver status\`). For a second one name another folder with --data, and another --port`);
    const stack = await startStack({ dataDir, port: first }).catch((error) => {
      console.error(`quicksilver: ${error.message}`);
      noteStopped(dataDir, error.message);
      process.exit(1);
    });
    noteRunning({
      data: dataDir, port: first, listen: process.env.QUICKSILVER_LISTEN ?? "127.0.0.1", url: process.env.QUICKSILVER_URL, mcp: process.env.QUICKSILVER_MCP_URL, root, started: new Date().toISOString(),
      pid: process.pid, processes: stack.processes, logs: process.env.QUICKSILVER_LOGS, logFrom: stack.logFrom, unit: unitOfThis(), kernel: stack.kernel, limits: stack.limits, commit: quicksilverCommit(), version: release?.version,
    });
    for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => stack.stop().then(() => process.exit(0)));
    say(`Quicksilver ${release ? `${release.version} ` : ""}is at ${process.env.QUICKSILVER_URL ?? stack.url.gateway}/   kernel ${stack.kernel.slice(0, 12)}`);
    say(`  agents come to ${agentsAt({ port: first, listen: process.env.QUICKSILVER_LISTEN, url: process.env.QUICKSILVER_URL, mcp: process.env.QUICKSILVER_MCP_URL })}   the node itself is at ${stack.url.node}`);
    if (stack.ownerLink) say(`\nNobody owns this server yet. Open this once to become its owner:\n  ${stack.ownerLink}\n`);
    return new Promise(() => {});
  },

  async status(options) {
    const said = await status(await findInstall(options));
    say(options.json ? JSON.stringify(said, null, 2) : statusLines(said).join("\n"));
    return said.running && said.processes.every((p) => p.answers !== false) ? 0 : 1;
  },

  async doctor(options) {
    const { inUse } = await import("../scripts/dev.mjs");
    const found = await doctor(await findInstall(options), { inUse });
    say(options.json ? JSON.stringify(found, null, 2) : doctorLines(found).join("\n"));
    return found.some((one) => one.state === "fail") ? 1 : 0;
  },

  async apps(options) {
    const { apps, appsLines } = await import("./apps.mjs");
    const said = await apps(await findInstall(options));
    say(options.json ? JSON.stringify(said, null, 2) : appsLines(said).join("\n"));
  },

  async people(options) {
    const { people, peopleLines } = await import("./people.mjs");
    const said = people(await findInstall(options));
    say(options.json ? JSON.stringify(said, null, 2) : peopleLines(said).join("\n"));
  },

  async "owner-link"(options, words) {
    const install = await agreed(options, "gets a link that signs a browser in as an owner of it");
    const own = await ownership(install);
    const at = `${install.url}/apps/quicksilver/ui/`;
    if (own.status === "Unclaimed") return say(`Nobody owns this server yet. Open this once to become its owner:\n  ${at}#claim=${own.setup_code}`);
    const owner = await oneOwner(install, own, words.length ? words.join(" ") : undefined, "Say which: `quicksilver owner-link <name or id>`");
    const id = randomBytes(12).toString("hex");
    const code = randomBytes(24).toString("hex");
    const made = await call(install.at.node, own.system, "POST", `${OWN_AT_NODE}/DeviceLink('${id}')/App.offer_for`, { who: owner.id, code });
    if (made.status !== 200) throw new Trouble(`the link was not made: ${made.body?.why ?? made.status}`);
    // A browser that is signed in as somebody else asks first, and says who the link is.
    const { name } = owner;
    say(`Open this within ten minutes to sign that browser in as ${name ?? "the owner of this server"}. It works once:\n  ${at}#device=${id}.${code}${name ? `.${Buffer.from(name).toString("base64url")}` : ""}`);
  },

  async "sign-in"(options, words) {
    const { signIn } = await import("./sign-in.mjs");
    await signIn(words, options, { find: (what) => agreed(options, what), say });
  },

  async "sign-up"(options, [places]) {
    if (places !== undefined && !/^\d{1,5}$/.test(places)) throw new Trouble("say how many more people may sign up: `quicksilver sign-up 20`, or 0 for nobody");
    const install = await agreed(options, places === undefined ? null : Number(places) ? `lets ${places} more people sign up` : "lets nobody sign up any more");
    const own = await ownership(install);
    if (places !== undefined) {
      const said = await call(install.at.node, own.system, "POST", `${OWN_AT_NODE}/Install('main')/App.set_places`, { places: Number(places) });
      if (said.status !== 200) throw new Trouble(`nothing was changed: ${said.body?.why ?? said.status}`);
    }
    const left = places === undefined ? own.places ?? 0 : Number(places);
    say(left ? `${left} more ${left === 1 ? "person" : "people"} may sign up at ${install.url}` : "Nobody may sign up. Owners make forges, and people come by an invite.");
  },

  async logs(options, [name]) {
    const count = Number(options.lines ?? 100);
    if (!Number.isInteger(count) || count < 0) throw new Trouble("-n takes a number of lines");
    await showLogs(await agreed(options), name, { count, follow: options.follow, say });
  },

  async backup(options, [to]) {
    if (!to) throw new Trouble("say where: `quicksilver backup <folder>`");
    const { backup } = await import("./backup.mjs");
    const install = await agreed(options, "is copied with its keys");
    const made = await backup(install, to);
    say(`Copied ${made.files} databases (${bytes(made.bytes)}) and the keys of ${short(install.data)} into ${short(made.to)}.`);
    say(`Whoever has this folder has everything in it. To run from it: ${COMMAND} serve --data ${made.to}`);
  },

  async rehearse(options) {
    const { rehearse } = await import("./rehearse.mjs");
    // The port is where to rehearse. Which install it is about is said by its data.
    const install = await agreed({ data: options.data, yes: options.yes }, options.keep ? "is copied with its keys, and the copy stays" : null);
    if (!options.json) say(`Rehearsing ${release ? release.version : "this code"} (${quicksilverCommit()?.slice(0, 12) ?? "no commit"}, kernel ${kernelOf().built?.slice(0, 12)}) on the records of ${install.url}`);
    const said = await rehearse(install, { port: options.port, keep: options.keep, say: options.json ? undefined : (line) => say(`  ${line}`) });
    if (options.json) say(JSON.stringify(said, null, 2));
    else {
      for (const { app, from, to } of said.moved) say(`  ${app}: ${from === null ? "new" : `version ${from} to ${to}`}`);
      if (!said.moved.length) say("  no app got another version");
      for (const line of said.trouble) say(`  TROUBLE  ${line}`);
      say(said.ok ? "Nothing was refused." : "Not everything went.");
      if (said.data) say(`The copy is in ${said.data}. It holds the keys: delete it when you are done.`);
    }
    return said.ok ? 0 : 1;
  },

  async version({ json, short: brief }) {
    const { PROTOCOL } = await import("../machine/quicksilver-machine.mjs");
    const { pinned, built } = kernelOf();
    const is = { version: release?.version ?? "source", quicksilver: quicksilverCommit(), kernel: release ? release.kernel : built ?? pinned, node: process.versions.node, platform: release?.platform ?? `${process.platform}-${process.arch}`, server: release ? release.server : built !== null, machine: PROTOCOL };
    if (json) return say(JSON.stringify(is, null, 2));
    if (brief) return say(is.version);
    say(`quicksilver ${is.version} (${is.platform})`);
    say(`  source   ${is.quicksilver ?? "unknown"}`);
    say(`  kernel   ${is.kernel}${is.server ? "" : release ? "   (no server for this system: it can be a machine)" : "   (not built yet)"}`);
    say(`  node     ${is.node}`);
    say(`  machine  protocol ${is.machine}`);
  },

  async install({ to }) {
    if (!release) throw new Trouble("this is a checkout. `quicksilver service` puts its command on your PATH");
    const { installSelf } = await import("./service.mjs");
    installSelf({ to, say });
  },

  async setup() {
    if (release) return say("a release has all it needs in it");
    if (packagesBehind()) { say("packages: installing"); installPackages((folder) => ran("npm", ["ci", "--silent"], { cwd: folder })); }
    ran(join(root, "scripts/kernel.sh"), []);
  },

  async kernel(options, [what = "show"]) {
    if (release && what !== "show") throw new Trouble("a release has its kernel in it. A checkout can build another");
    if (what === "build") return ran(join(root, "scripts/kernel.sh"), []);
    if (what === "bump") return ran(join(root, "scripts/kernel.sh"), ["bump"]);
    if (what !== "show") throw new Trouble("`quicksilver kernel` shows it, `quicksilver kernel build` builds it and `quicksilver kernel bump` moves to the newest");
    const { pinned, built, bin } = kernelOf();
    say(`this code names  ${pinned}`);
    say(`built            ${built ?? "nothing yet"}${built && built !== pinned ? "   (`quicksilver kernel build` builds the one it names)" : ""}`);
    if (built) say(`                 ${short(bin)}: ${KERNEL_PROGRAMS.join(", ")}`);
    return built === pinned ? 0 : 1;
  },

  async service(options) {
    const service = await import("./service.mjs");
    if (options.print) return say(service.unitText().trimEnd());
    const command = release ? service.installSelf({ say }) : service.linkCommand();
    const unit = service.writeUnit({ force: options.force });
    say(`${short(command)} is the command, and ${short(unit)} the service.`);
    for (const line of service.next(unit)) say(line);
  },

  async outbound(options, [what, address]) {
    const { change, listed } = await import("./outbound.mjs");
    if (what && (!["add", "remove"].includes(what) || !address)) throw new Trouble("`quicksilver outbound` shows what is listed, and `quicksilver outbound add <address>` and `remove <address>` change it");
    const install = await agreed(options, what && (what === "add" ? "lets its apps reach a private address" : "keeps its apps from an address"));
    if (what) await change(install, what, address, options.forge);
    const all = listed(install.data);
    if (options.json) return say(JSON.stringify(all, null, 2));
    say(all.length ? "Apps and model connections reach the public internet, and besides it:" : "Apps and model connections reach the public internet and nothing else.");
    for (const { address: at, forge } of all) say(`  ${at.padEnd(28)} ${forge ? `the forge ${forge}` : "every forge"}`);
  },

  async token(options) {
    const install = await agreed(options, "gives a token that builds and changes a forge's apps");
    await ownership(install); // says it when nothing runs there
    const forges = await forgesOf(install);
    if (!forges.some((forge) => forge.id === options.forge)) {
      if (!forges.length) throw new Trouble("a token is for the apps of one forge, and there is none yet. `quicksilver owner-link` prints the link that makes the first");
      throw new Trouble(`${options.forge === undefined ? "a token is for the apps of one forge. Say which" : `there is no forge ${options.forge}. There ${forges.length > 1 ? "are" : "is"}`}:\n${forges.map(({ id, title }) => `  --forge ${id.padEnd(16)} ${title}`).join("\n")}`);
    }
    say(mint(keyOf(install), { subject: "builder", tenant: options.forge, agent: "builder", agentKind: "builder", roles: ["admin"], ttl: 3600 }));
  },

  async help() { say(HELP()); },
};

async function ownCommand(name, args) {
  const run = (await import(pathToFileURL(join(root, "cli", `${name}.mjs`)).href))[name];
  if (OWN[name].alone) return run(args);
  /** Take one of the options that every command has out of what this one is given. */
  const taken = (option) => { const at = args.indexOf(option); return at < 0 ? undefined : args.splice(at, 2)[1]; };
  const install = await agreed({ data: taken("--data"), port: taken("--port") });
  return run(args, { install });
}

/** Run one command. Answers with the exit code. */
export async function main(args) {
  try {
    if (own(args[0])) return await ownCommand(args[0], args.slice(1));
  } catch (error) {
    console.error(`quicksilver: ${error.message}`);
    return 1;
  }
  let options, words;
  try {
    ({ values: options, positionals: words } = parseArgs({ args, options: OPTIONS, allowPositionals: true }));
  } catch (error) {
    // Node says after the first sentence how to pass it as a word, which no command here takes.
    console.error(`quicksilver: ${error.message.split(". ")[0]}. \`quicksilver help\` lists what there is`);
    return 2;
  }
  const [name = "help", ...rest] = words;
  const command = options.version ? COMMANDS.version : options.help ? COMMANDS.help : Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : null;
  if (!command) { console.error(`quicksilver: there is no command ${name}. \`quicksilver help\` lists them`); return 2; }
  try {
    return (await command(options, rest)) ?? 0;
  } catch (error) {
    if (error instanceof Trouble || error.syscall) { console.error(`quicksilver: ${error.message}`); return 1; }
    throw error;
  }
}
