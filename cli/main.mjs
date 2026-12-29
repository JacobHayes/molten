// The `molten` command. Each command is a few lines here and its work beside it.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { bytes, doctor, doctorLines, status, statusLines } from "./checks.mjs";
import {
  call, DEFAULT_PORT, findInstall, KERNEL_PROGRAMS, kernelOf, keyOf, mint, moltenCommit, noteRunning, ownership, packagesBehind, packagesElsewhere, packagesInstalled, root, short, SYSTEM, Trouble, unitOfThis,
} from "./install.mjs";
import { showLogs } from "./logs.mjs";

const say = (line = "") => console.log(line);

const HELP = `molten <command>

  start                  run Molten until it is stopped
  status                 what runs, where, from which code, and who owns it
  doctor                 look for what is wrong, and say what to do about it
  owner-link             print a link that signs one browser in as the owner, once and within ten minutes
  logs [name]            what the processes said. -f follows, -n <lines> says how many
  backup <folder>        copy the records and keys into a new folder, while Molten runs or not
  rehearse               start this code on a copy of the records, on spare ports, and say what is refused.
                         --keep leaves the copy there
  setup                  what an upgrade needs before a start: install the packages and build the kernel, if either
                         is behind
  kernel [build|bump]    which kernel this code names and has; build it; or move to the newest of its branch
  service                put \`molten\` on your PATH and write the systemd user unit. --print only shows the unit,
                         --force replaces one that is there
  token                  print a token, good for an hour, for an agent of your own that builds apps

Every command finds the Molten that runs by itself. These name another:
  --data <folder>        where its records are (or MOLTEN_DATA)
  --port <port>          its first port (or MOLTEN_PORT)
  --json                 for status, doctor and rehearse: the same as JSON

What a start reads from the environment is listed at the top of scripts/dev.mjs.`;

const OPTIONS = {
  data: { type: "string" }, port: { type: "string" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" },
  follow: { type: "boolean", short: "f" }, lines: { type: "string", short: "n" }, keep: { type: "boolean" }, print: { type: "boolean" }, force: { type: "boolean" },
};

/** Run a program with this terminal, and say so when it fails. */
function ran(command, args, options = {}) {
  const done = spawnSync(command, args, { cwd: root, stdio: "inherit", ...options });
  if (done.error) throw new Trouble(`${command} could not be run: ${done.error.message}`);
  if (done.status !== 0) throw new Trouble(`${command} ${args.join(" ")} failed (${done.status ?? done.signal})`);
}

const COMMANDS = {
  async start({ data, port }) {
    const { startStack } = await import("../scripts/dev.mjs");
    const { pinned, built } = kernelOf();
    if (built && built !== pinned && !process.env.MOLTEN_KERNEL_COMMIT) console.error(`molten: the kernel that is built is ${built.slice(0, 12)}, and this code names ${pinned?.slice(0, 12)}. \`molten setup\` builds that one`);
    const dataDir = resolve(data ?? process.env.MOLTEN_DATA ?? join(root, ".molten/data"));
    const first = Number(port ?? process.env.MOLTEN_PORT ?? DEFAULT_PORT);
    const stack = await startStack({ dataDir, port: first }).catch((error) => {
      console.error(`molten: ${error.message}`);
      process.exit(1);
    });
    noteRunning({
      data: dataDir, port: first, listen: process.env.MOLTEN_LISTEN ?? "127.0.0.1", url: process.env.MOLTEN_URL, mcp: process.env.MOLTEN_MCP_URL, root, started: new Date().toISOString(),
      pid: process.pid, processes: stack.processes, logs: process.env.MOLTEN_LOGS, logFrom: stack.logFrom, unit: unitOfThis(), kernel: stack.kernel, commit: moltenCommit(),
    });
    for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => stack.stop().then(() => process.exit(0)));
    say(`Molten is at ${process.env.MOLTEN_URL ?? stack.url.gateway}/   kernel ${stack.kernel.slice(0, 12)}`);
    say(`  agents come to ${process.env.MOLTEN_MCP_URL ?? stack.url.mcp}   the node itself is at ${stack.url.node}`);
    if (stack.ownerLink) say(`\nNobody owns this install yet. Open this once to become its owner:\n  ${stack.ownerLink}\n`);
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

  async "owner-link"(options) {
    const install = await findInstall(options);
    const own = await ownership(install);
    const at = `${install.url}/apps/molten/ui/`;
    if (own.status === "Unclaimed") return say(`Nobody owns this install yet. Open this once to become its owner:\n  ${at}#claim=${own.setup_code}`);
    const id = randomBytes(12).toString("hex");
    const code = randomBytes(24).toString("hex");
    const made = await call(install.at.node, own.system, "POST", `/automatons/${SYSTEM}/DeviceLink('${id}')/App.offer_for`, { who: own.owner, code });
    if (made.status !== 200) throw new Trouble(`the link was not made: ${made.body?.why ?? made.status}`);
    say(`Open this within ten minutes to sign that browser in as the install's owner. It works once:\n  ${at}#device=${id}.${code}`);
  },

  async logs(options, [name]) {
    const count = Number(options.lines ?? 100);
    if (!Number.isInteger(count) || count < 0) throw new Trouble("-n takes a number of lines");
    await showLogs(await findInstall(options), name, { count, follow: options.follow, say });
  },

  async backup(options, [to]) {
    if (!to) throw new Trouble("say where: `molten backup <folder>`");
    const { backup } = await import("./backup.mjs");
    const install = await findInstall(options);
    const made = await backup(install, to);
    say(`Copied ${made.files} databases (${bytes(made.bytes)}) and the keys of ${short(install.data)} into ${short(made.to)}.`);
    say(`Whoever has this folder has everything in it. To run from it: molten start --data ${made.to}`);
  },

  async rehearse(options) {
    const { rehearse } = await import("./rehearse.mjs");
    // The port is where to rehearse. Which install it is about is said by its data.
    const install = await findInstall({ data: options.data });
    if (!options.json) say(`Rehearsing this code (${moltenCommit()?.slice(0, 12) ?? "no commit"}, kernel ${kernelOf().built?.slice(0, 12)}) on the records of ${install.url}`);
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

  async setup() {
    if (packagesElsewhere()) say("packages: node_modules is a link to another checkout's, and is left as it is");
    else if (packagesBehind()) { say("packages: installing"); ran("npm", ["ci", "--silent"]); packagesInstalled(); }
    ran(join(root, "scripts/kernel.sh"), []);
  },

  async kernel(options, [what = "show"]) {
    if (what === "build") return ran(join(root, "scripts/kernel.sh"), []);
    if (what === "bump") return ran(join(root, "scripts/kernel.sh"), ["bump"]);
    if (what !== "show") throw new Trouble("`molten kernel` shows it, `molten kernel build` builds it and `molten kernel bump` moves to the newest");
    const { pinned, built, bin } = kernelOf();
    say(`this code names  ${pinned}`);
    say(`built            ${built ?? "nothing yet"}${built && built !== pinned ? "   (`molten kernel build` builds the one it names)" : ""}`);
    if (built) say(`                 ${short(bin)}: ${KERNEL_PROGRAMS.join(", ")}`);
    return built === pinned ? 0 : 1;
  },

  async service(options) {
    const { linkCommand, unitText, writeUnit } = await import("./service.mjs");
    if (options.print) return say(unitText().trimEnd());
    const unit = writeUnit({ force: options.force });
    say(`${short(linkCommand())} is the command, and ${short(unit)} the unit.`);
    say(`What differs on this machine (the address, the port, where the data is) goes into ${short(unit)}.d/local.conf. Then:`);
    say("  systemctl --user daemon-reload && systemctl --user enable --now molten");
  },

  async token(options) {
    const install = await findInstall(options);
    say(mint(keyOf(install), { subject: "builder", agent: "builder", agentKind: "builder", roles: ["admin"], ttl: 3600 }));
  },

  async help() { say(HELP); },
};

/** Run one command. Answers with the exit code. */
export async function main(args) {
  let options, words;
  try {
    ({ values: options, positionals: words } = parseArgs({ args, options: OPTIONS, allowPositionals: true }));
  } catch (error) {
    console.error(`molten: ${error.message}`);
    return 2;
  }
  const [name = "help", ...rest] = words;
  const command = options.help ? COMMANDS.help : Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : null;
  if (!command) { console.error(`molten: there is no command ${name}. \`molten help\` lists them`); return 2; }
  try {
    return (await command(options, rest)) ?? 0;
  } catch (error) {
    if (error instanceof Trouble) { console.error(`molten: ${error.message}`); return 1; }
    throw error;
  }
}
