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
import { goes } from "../system/server.mjs";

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

/** A line of help: what to type, and what it does in as many lines as that takes. */
const line = (name, what) => `  ${name.padEnd(30)} ${what.replace(/(.{1,86})(?: |$)/g, (_, part, at) => (at ? `\n${" ".repeat(33)}${part}` : part))}`;

const OPTIONS = {
  data: { type: "string" }, port: { type: "string" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" },
  follow: { type: "boolean", short: "f" }, lines: { type: "string", short: "n" }, keep: { type: "boolean" }, print: { type: "boolean" }, force: { type: "boolean" },
  to: { type: "string" }, forge: { type: "string" }, yes: { type: "boolean", short: "y" }, short: { type: "boolean" }, version: { type: "boolean" },
  proxy: { type: "string", multiple: true }, direct: { type: "boolean" }, "with-forges": { type: "boolean" }, role: { type: "string" }, owner: { type: "string" },
};

/** Run a program with this terminal, and say so when it fails. */
function ran(command, args, options = {}) {
  const done = spawnSync(command, args, { cwd: root, stdio: "inherit", ...options });
  if (done.error) throw new Trouble(`${command} could not be run: ${done.error.message}`);
  if (done.status !== 0) throw new Trouble(`${command} ${args.join(" ")} failed (${done.status ?? done.signal})`);
}

/**
 * Run a command that takes its own words and options: `cli/<name>.mjs`, which exports a function of that name. It is handed
 * `{ install }`, the Quicksilver it is about, unless it is `alone`.
 */
async function ownCommand(name, args, alone) {
  const run = (await import(pathToFileURL(join(root, "cli", `${name}.mjs`)).href))[name];
  if (args.length === 0) return run(["help"], {});
  if (alone) return run(args);
  /** Take one of the options that every command has out of what this one is given. */
  const taken = (option) => { const at = args.indexOf(option); return at < 0 ? undefined : args.splice(at, 2)[1]; };
  const install = await agreed({ data: taken("--data"), port: taken("--port") });
  return run(args, { install });
}

/** What lists and changes what is on a server (`server.mjs`), for the actions that need it. */
const admin = () => import("./server.mjs");

/** List what is on a server that runs: what `read` of `server.mjs` gives, and what `lines` makes of it. */
async function list(options, read, lines, ...more) {
  const all = await admin(), said = await all[read](await findInstall(options), ...more);
  say(options.json ? JSON.stringify(said, null, 2) : all[lines](said).join("\n"));
}

/** Make one move on a server that runs, once `what` is agreed to, and say that it is done. `check` is asked first. */
async function change(options, what, [record, id, name, input], done, check) {
  const { move } = await admin(), install = await agreed(options, what);
  await ownership(install); // says it when nothing runs there
  await check?.(install);
  await move(install, record, id, name, input);
  say(done);
}

/** As many words as an action takes, or how to say them. */
function wordsFor(words, how, count = [...how.matchAll(/<[^>]+>/g)].length) {
  if (words.length !== count) throw new Trouble(`say it as \`quicksilver ${how}\``);
  return words;
}

/** An app as `<forge>/<app>`. */
function appIn(words, how) {
  const [forge, app, ...more] = wordsFor(words, how, 1)[0].split("/");
  if (!forge || !app || more.length) throw new Trouble(`name the app with its forge: \`quicksilver ${how}\`, as \`quicksilver app list\` lists them`);
  return [forge, app];
}

const ROLES = ["viewer", "participant", "editor", "admin"];
function roleOf(role) {
  if (!ROLES.includes(role)) throw new Trouble(`${role === undefined ? "say which role" : `${role} is no role`}: ${ROLES.join(", ")}`);
  return role;
}

/** Delete a forge or a person: say all that goes, have it agreed to, and wait until it is gone. */
async function remove(options, [id], what) {
  const { agree, ask, goesLines } = await admin();
  const install = await agreed(options);
  const asked = await ask(install, { ...what, with_forges: !!options["with-forges"] });
  const note = options.json ? console.error : say;
  for (const line of goesLines(asked)) note(line);
  if (!options.yes) {
    if (!process.stdin.isTTY) throw new Trouble("nothing was deleted. Say --yes to go on without being asked");
    // It is named, since an id says little to whoever types it, and another one may be a letter away.
    const { word } = goes(asked), question = createInterface({ input: process.stdin, output: process.stderr });
    const said = await question.question(`This cannot be undone. Type ${word} to go on: `).finally(() => question.close());
    if (said.trim() !== word) throw new Trouble("nothing was deleted");
  }
  await agree(install, asked);
  say(options.json ? JSON.stringify({ deleted: id, forges: asked.forges, counts: asked.counts }, null, 2) : "Deleted. A backup that was made before still has it all.");
}

/** Change what apps may reach if `what` is "add" or "remove", and say what it is. */
async function outbound(options, what, [address] = []) {
  const { change, listed } = await import("./outbound.mjs");
  if (what && !address) throw new Trouble(`say which address: \`quicksilver outbound ${what} <address>\``);
  const install = await agreed(options, what && (what === "add" ? "lets its apps reach a private address" : "keeps its apps from an address"));
  if (what) await change(install, what, address, options.forge);
  const all = listed(install.data);
  if (options.json) return say(JSON.stringify(all, null, 2));
  say(all.length ? "Apps and model connections reach the public internet, and besides it:" : "Apps and model connections reach the public internet and nothing else.");
  for (const { address: at, forge } of all) say(`  ${at.padEnd(28)} ${forge ? `the forge ${forge}` : "every forge"}`);
}

/** What is called by itself: what starts Quicksilver, and what a service, an installer or a script does before that. */
const TOP = {
  async serve({ data, port }) {
    const { startStack } = await import("../scripts/dev.mjs");
    const { pinned, built } = kernelOf();
    if (built && built !== pinned && !process.env.QUICKSILVER_KERNEL_COMMIT) console.error(`quicksilver: the kernel that is built is ${built.slice(0, 12)}, and this code names ${pinned?.slice(0, 12)}. \`quicksilver setup\` builds that one`);
    const dataDir = resolve(data ?? process.env.QUICKSILVER_DATA ?? defaultData());
    const first = portOf(port ?? process.env.QUICKSILVER_PORT ?? DEFAULT_PORT);
    const there = await runsOn(dataDir);
    if (there && leftBehind(there)) throw new Trouble(`the last start on ${short(dataDir)} was killed, and its processes still run. End them first:  ${leftBehind(there)}`);
    if (there) throw new Trouble(`Quicksilver runs on ${short(dataDir)} already, at ${there.url ?? `http://${there.listen === "0.0.0.0" ? "127.0.0.1" : there.listen}:${there.port}`} (\`quicksilver server status\`). For a second one name another folder with --data, and another --port`);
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

  async setup() {
    if (release) return say("a release has all it needs in it");
    if (packagesBehind()) { say("packages: installing"); installPackages((folder) => ran("npm", ["ci", "--silent"], { cwd: folder })); }
    ran(join(root, "scripts/kernel.sh"), []);
  },

  async install({ to }) {
    if (!release) throw new Trouble("this is a checkout. `quicksilver server service` puts its command on your PATH");
    const { installSelf } = await import("./service.mjs");
    installSelf({ to, say });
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
};
const TOP_SAYS = () => [
  line("serve", "run Quicksilver until it is stopped"),
  release ? line("install", "put this file at ~/.local/bin/quicksilver. --to <folder> names another") : line("setup", "what an upgrade needs before a start: the packages and the kernel, if either is behind"),
  line("version", "which Quicksilver and which kernel this is. --short is the version alone, --json all of it"),
];

/** What there is to do with each thing that a server has. An action may be a group again. One without `actions` takes its own words, and lists them itself. */
const GROUPS = {
  server: { what: "the server itself: what runs, what is wrong, its logs, backups and the service that keeps it running", actions: {
    status: {
      use: "status", what: "what runs, where, from which code, and who owns it", options: "--json",
      async run(options) {
        const said = await status(await findInstall(options));
        say(options.json ? JSON.stringify(said, null, 2) : statusLines(said).join("\n"));
        return said.running && said.processes.every((p) => p.answers !== false) ? 0 : 1;
      },
    },
    doctor: {
      use: "doctor", what: "look for what is wrong, and say what to do about it", options: "--json",
      async run(options) {
        const { inUse } = await import("../scripts/dev.mjs");
        const found = await doctor(await findInstall(options), { inUse });
        say(options.json ? JSON.stringify(found, null, 2) : doctorLines(found).join("\n"));
        return found.some((one) => one.state === "fail") ? 1 : 0;
      },
    },
    logs: {
      use: "logs [name]", what: "what the processes said. -f follows, -n <lines> says how many",
      async run(options, [name]) {
        const count = Number(options.lines ?? 100);
        if (!Number.isInteger(count) || count < 0) throw new Trouble("-n takes a number of lines");
        await showLogs(await agreed(options), name, { count, follow: options.follow, say });
      },
    },
    backup: {
      use: "backup <folder>", what: "copy the records and keys into a new folder, while Quicksilver runs or not", options: "--yes",
      async run(options, [to]) {
        if (!to) throw new Trouble("say where: `quicksilver server backup <folder>`");
        const { backup } = await import("./backup.mjs");
        const install = await agreed(options, "is copied with its keys");
        const made = await backup(install, to);
        say(`Copied ${made.files} databases (${bytes(made.bytes)}) and the keys of ${short(install.data)} into ${short(made.to)}.`);
        say(`Whoever has this folder has everything in it. To run from it: ${COMMAND} serve --data ${made.to}`);
      },
    },
    rehearse: {
      use: "rehearse", what: "start this code on a copy of the records, on spare ports, and say what is refused. --keep leaves the copy there", options: "--json --yes",
      async run(options) {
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
    },
    service: {
      use: "service", what: "keep Quicksilver running as a service of this user. --print only shows what is written, --force replaces one that is there",
      async run(options) {
        const service = await import("./service.mjs");
        if (options.print) return say(service.unitText().trimEnd());
        const command = release ? service.installSelf({ say }) : service.linkCommand();
        const unit = service.writeUnit({ force: options.force });
        say(`${short(command)} is the command, and ${short(unit)} the service.`);
        for (const line of service.next(unit)) say(line);
      },
    },
  } },
  forge: { what: "the forges on the server", actions: {
    list: {
      use: "list", what: "every forge, with how many people and apps it has", options: "--json",
      run: (options) => list(options, "forges", "forgesLines"),
    },
    token: {
      use: "token <id>", what: "print a token, good for an hour, for an agent of your own that builds apps in that forge", options: "--yes",
      async run(options, [id]) {
        const install = await agreed(options, "gives a token that builds and changes a forge's apps");
        await ownership(install); // says it when nothing runs there
        const forges = await forgesOf(install);
        if (!forges.some((forge) => forge.id === id)) {
          if (!forges.length) throw new Trouble("a token is for the apps of one forge, and there is none yet. `quicksilver sign-in owner-link` prints the link that makes the first");
          throw new Trouble(`${id === undefined ? "a token is for the apps of one forge. Say which" : `there is no forge ${id}. There ${forges.length > 1 ? "are" : "is"}`}:\n${forges.map(({ id, title }) => `  quicksilver forge token ${id.padEnd(16)}   # ${title}`).join("\n")}`);
        }
        say(mint(keyOf(install), { subject: "builder", tenant: id, agent: "builder", agentKind: "builder", roles: ["admin"], ttl: 3600 }));
      },
    },
    member: { what: "who is in a forge, and as what", actions: {
      list: {
        use: "list <forge>", what: "everybody in it, with their role", options: "--json",
        run: (options, words) => list(options, "members", "membersLines", ...wordsFor(words, "forge member list <forge>")),
      },
      role: {
        use: "role <forge> <person> <role>", what: `give somebody in it another role: ${ROLES.join(", ")}`, options: "--yes",
        run(options, words) {
          const [forge, who, role] = wordsFor(words, "forge member role <forge> <person> <role>");
          return change(options, "changes what somebody may do in a forge", ["Forge", forge, "set_role", { who, role: roleOf(role) }], `They are ${role} there now.`);
        },
      },
      remove: {
        use: "remove <forge> <person>", what: "take somebody out of it. They stay on the server, with their other forges", options: "--yes",
        run(options, words) {
          const [forge, who] = wordsFor(words, "forge member remove <forge> <person>");
          return change(options, "takes somebody out of a forge", ["Forge", forge, "remove", { who }], "They are out. A new invite lets them in again.");
        },
      },
    } },
    invite: {
      use: "invite <forge>", what: "print a link that lets one person in, within a week. --role says as what, participant if it does not", options: "--yes",
      async run(options, words) {
        const [forge] = wordsFor(words, "forge invite <forge>"), role = roleOf(options.role ?? "participant"), code = randomBytes(12).toString("hex");
        const install = await agreed(options, "gets a link that lets somebody into a forge");
        await ownership(install);
        await (await admin()).move(install, "Forge", forge, "invite", { code, role });
        say(`This lets one person in as ${role}, within a week:\n  ${install.url}/apps/quicksilver/ui/#join=${forge}.${code}`);
      },
    },
    rename: {
      use: "rename <forge> <name>", what: "say what it is called", options: "--yes",
      run(options, [forge, ...name]) {
        const title = name.join(" ").trim();
        if (!forge || !title) throw new Trouble("say it as `quicksilver forge rename <forge> <name>`");
        return change(options, "gives a forge another name", ["Forge", forge, "retitle", { title }], `It is called ${title} now.`);
      },
    },
    delete: {
      use: "delete <id>", what: "delete it with its apps, their records and files, and all else in it. Says what goes, and asks", options: "--json --yes",
      run: (options, words) => remove(options, wordsFor(words, "forge delete <id>"), { forge: words[0] }),
    },
  } },
  app: { what: "the apps in the forges", actions: {
    list: {
      use: "list", what: "every forge's apps, and who each is open to", options: "--json",
      run: (options) => list(options, "apps", "appsLines"),
    },
    "put-away": {
      use: "put-away <forge>/<app>", what: "keep everybody out of an app, and keep what is in it", options: "--yes",
      run(options, words) {
        const [forge, app] = appIn(words, "app put-away <forge>/<app>");
        return change(options, "has an app put away, for everybody in its forge", ["Forge", forge, "put_away", { app }], "Nobody can open it now. What is in it is kept.");
      },
    },
    "bring-back": {
      use: "bring-back <forge>/<app>", what: "let its forge use it again", options: "--yes",
      run(options, words) {
        const [forge, app] = appIn(words, "app bring-back <forge>/<app>");
        return change(options, "has an app brought back", ["Forge", forge, "bring_back", { app }], "It is there again, with all that was in it.");
      },
    },
    public: {
      use: "public [on|off]", what: "whether forges may open apps to people who are not signed in. Off closes those that are open", options: "--yes",
      async run(options, words) {
        if (words.length > 1 || (words.length && !["on", "off"].includes(words[0]))) throw new Trouble("say it as `quicksilver app public on`, or off");
        if (words.length) return change(options, words[0] === "on" ? "lets its forges have public apps" : "closes its public apps", ["Install", "main", "set_public", { on: words[0] === "on" }], words[0] === "on" ? "Forges may have public apps. Their admins say which." : "No app is public now.");
        say((await ownership(await findInstall(options))).public_apps ? "Forges may have public apps." : "No app is public.");
      },
    },
    rules: {
      use: "rules", what: "which version each is at, what it was made from, and whether its rules are read the newest way. It reads the files, so it works on a backup too", options: "--json",
      async run(options) {
        const { rules, rulesLines } = await import("./rules.mjs");
        const said = await rules(await findInstall(options));
        say(options.json ? JSON.stringify(said, null, 2) : rulesLines(said).join("\n"));
      },
    },
  } },
  person: { what: "everybody on the server", actions: {
    list: {
      use: "list", what: "their forges and roles, the apps they are a guest of, who owns the server, and how each can sign in again", options: "--json",
      run: (options) => list(options, "people", "peopleLines"),
    },
    owner: { what: "who owns the server", actions: {
      add: {
        use: "add <person>", what: "make somebody an owner too", options: "--yes",
        run(options, words) {
          const [who] = wordsFor(words, "person owner add <person>");
          return change(options, "gets another owner", ["Install", "main", "add_owner", { who }], "They own this server now, with everybody who did.", async (install) => (await admin()).somebody(install, who));
        },
      },
      remove: {
        use: "remove <person>", what: "make them one no more. They stay in their forges, and a server keeps an owner", options: "--yes",
        run(options, words) {
          const [who] = wordsFor(words, "person owner remove <person>");
          return change(options, "loses an owner", ["Install", "main", "remove_owner", { who }], "They are no owner of this server any more.");
        },
      },
    } },
    link: {
      use: "link <person>", what: "print a link that signs one browser in as them, once and within a day, for who lost every device", options: "--yes",
      async run(options, words) {
        const [who] = wordsFor(words, "person link <person>"), { move, newId, somebody } = await admin();
        const install = await agreed(options, "gets a link that signs a browser in as somebody on it");
        const { name } = await somebody(install, who), id = newId(), code = newId();
        await move(install, "DeviceLink", id, "offer_to", { who, code });
        say(`Send this to ${name ?? "them"} and to nobody else. It signs one browser in as them, once, within a day:\n  ${install.url}/apps/quicksilver/ui/#device=${id}.${code}${name ? `.${Buffer.from(name).toString("base64url")}` : ""}`);
      },
    },
    "sign-out": {
      use: "sign-out <person>", what: "sign them out of every browser and app, if a device of theirs was stolen", options: "--yes",
      run(options, words) {
        const [who] = wordsFor(words, "person sign-out <person>");
        return change(options, "signs somebody out everywhere", ["Person", who, "sign_out_everywhere", {}], "They are signed out everywhere.", async (install) => (await admin()).somebody(install, who));
      },
    },
    delete: {
      use: "delete <id>", what: "delete how they sign in, their places in forges and apps, their keys and chats. Says what goes, and asks. --with-forges also deletes the forges that nobody else is in", options: "--json --yes",
      run: (options, words) => remove(options, wordsFor(words, "person delete <id>"), { person: words[0] }),
    },
  } },
  "sign-in": { what: "how people get in: links, passkeys, Tailscale, and how many may sign up", actions: {
    show: {
      use: "show", what: "which ways are on, and how each owner signs in",
      async run(options) {
        const { signIn } = await import("./sign-in.mjs");
        await signIn([], options, { find: (what) => agreed(options, what), say });
      },
    },
    "owner-link": {
      use: "owner-link [name]", what: "print a link that signs one browser in as an owner, once and within ten minutes. The name says which, on a server with several", options: "--yes",
      async run(options, words) {
        const install = await agreed(options, "gets a link that signs a browser in as an owner of it");
        const own = await ownership(install);
        const at = `${install.url}/apps/quicksilver/ui/`;
        if (own.status === "Unclaimed") return say(`Nobody owns this server yet. Open this once to become its owner:\n  ${at}#claim=${own.setup_code}`);
        const owner = await oneOwner(install, own, words.length ? words.join(" ") : undefined, "Say which: `quicksilver sign-in owner-link <name or id>`");
        const id = randomBytes(12).toString("hex");
        const code = randomBytes(24).toString("hex");
        const made = await call(install.at.node, own.system, "POST", `${OWN_AT_NODE}/DeviceLink('${id}')/App.offer_for`, { who: owner.id, code });
        if (made.status !== 200) throw new Trouble(`the link was not made: ${made.body?.why ?? made.status}`);
        // A browser that is signed in as somebody else asks first, and says who the link is.
        const { name } = owner;
        say(`Open this within ten minutes to sign that browser in as ${name ?? "the owner of this server"}. It works once:\n  ${at}#device=${id}.${code}${name ? `.${Buffer.from(name).toString("base64url")}` : ""}`);
      },
    },
    passkeys: {
      use: "passkeys on|off", what: "whether people sign in with passkeys", options: "--yes",
      async run(options, words) {
        const { signIn } = await import("./sign-in.mjs");
        await signIn(["passkeys", ...words], options, { find: (what) => agreed(options, what), say });
      },
    },
    tailscale: {
      use: "tailscale on|off", what: "whether people sign in through Tailscale. --proxy <address> trusts what a proxy says of somebody, --direct asks Tailscale itself, --owner <login> says whose this server is, or makes whoever signs in with that login an owner of it too", options: "--yes",
      async run(options, words) {
        const { signIn } = await import("./sign-in.mjs");
        await signIn(["tailscale", ...words], options, { find: (what) => agreed(options, what), say });
      },
    },
    places: {
      use: "places [number]", what: "how many more people may sign up, each with one forge of their own. 0 closes it", options: "--yes",
      async run(options, [places]) {
        if (places !== undefined && !/^\d{1,5}$/.test(places)) throw new Trouble("say how many more people may sign up: `quicksilver sign-in places 20`, or 0 for nobody");
        const install = await agreed(options, places === undefined ? null : Number(places) ? `lets ${places} more people sign up` : "lets nobody sign up any more");
        const own = await ownership(install);
        if (places !== undefined) {
          const said = await call(install.at.node, own.system, "POST", `${OWN_AT_NODE}/Install('main')/App.set_places`, { places: Number(places) });
          if (said.status !== 200) throw new Trouble(`nothing was changed: ${said.body?.why ?? said.status}`);
        }
        const left = places === undefined ? own.places ?? 0 : Number(places);
        say(left ? `${left} more ${left === 1 ? "person" : "people"} may sign up at ${install.url}` : "Nobody may sign up. Owners make forges, and people come by an invite.");
      },
    },
  } },
  outbound: { what: "which private addresses apps and model connections may reach: none, unless listed", actions: {
    list: {
      use: "list", what: "what is listed", options: "--json",
      run: (options) => outbound(options),
    },
    add: {
      use: "add <address>", what: "let them reach it, at once. --forge <id> for one forge alone", options: "--json --yes",
      run: (options, words) => outbound(options, "add", words),
    },
    remove: {
      use: "remove <address>", what: "take it off. --forge <id> if it is listed for that one", options: "--json --yes",
      run: (options, words) => outbound(options, "remove", words),
    },
  } },
  feedback: { what: "what people said of this Quicksilver, and what came of it", run: (args) => ownCommand("feedback", args) },
  machine: { what: "this machine, attached to a forge", run: (args) => ownCommand("machine", args, true) },
  ...(release ? {} : { kernel: { what: "the kernel that this checkout runs", actions: {
    show: {
      use: "show", what: "which one this code names, and which is built",
      async run() {
        const { pinned, built, bin } = kernelOf();
        say(`this code names  ${pinned}`);
        say(`built            ${built ?? "nothing yet"}${built && built !== pinned ? "   (`quicksilver kernel build` builds the one it names)" : ""}`);
        if (built) say(`                 ${short(bin)}: ${KERNEL_PROGRAMS.join(", ")}`);
        return built === pinned ? 0 : 1;
      },
    },
    build: { use: "build", what: "build the one it names", run: () => ran(join(root, "scripts/kernel.sh"), []) },
    bump: { use: "bump", what: "move to the newest of its branch, and build that", run: () => ran(join(root, "scripts/kernel.sh"), ["bump"]) },
  } } }),
};

const help = () => [
  "quicksilver <command>", "", ...TOP_SAYS(), "", "quicksilver <group>, which lists what it has:", "",
  ...Object.entries(GROUPS).map(([name, { what }]) => line(name, what)),
].join("\n");

const serveHelp = () => [
  "quicksilver serve runs Quicksilver until it is stopped.", "",
  line("--data <folder>", "where its records are (or QUICKSILVER_DATA)"),
  line("--port <port>", "its first port (or QUICKSILVER_PORT)"),
  line("QUICKSILVER_URL", "the address people open, which every link starts with"),
  line("QUICKSILVER_LISTEN", "the address to listen on: 127.0.0.1, or 0.0.0.0 for other machines to reach it"),
  "", `The rest is listed at the top of ${release ? "https://github.com/JacobHayes/quicksilver/blob/main/scripts/dev.mjs" : "scripts/dev.mjs"}.`,
].join("\n");

/** What a group has, with what its actions have in common. */
const groupHelp = (name, { what, actions }) => {
  const has = (option) => Object.values(actions).some(({ options }) => options?.includes(option));
  const only = (option) => Object.entries(actions).filter(([, { options }]) => options?.includes(option)).map(([action]) => action).join(", ");
  return [
    `quicksilver ${name}: ${what}`, "", ...Object.entries(actions).map(([action, { use, what, actions }]) => line(use ?? `${action} ...`, actions ? `${what}. A group of its own` : what)),
    ...(name === "kernel" ? [] : ["", "It is about the Quicksilver that runs, unless one is named:", line("--data <folder>, --port <port>", "where its records are, or its first port (or QUICKSILVER_DATA, QUICKSILVER_PORT)")]),
    ...(has("--json") ? [line("--json", `the same as JSON: ${only("--json")}`)] : []), ...(has("--yes") ? [line("--yes", `go on without asking: ${only("--yes")}`)] : []),
  ].join("\n");
};

/** Run one command. Answers with the exit code. */
export async function main(args) {
  const group = Object.hasOwn(GROUPS, args[0]) ? GROUPS[args[0]] : null;
  if (group?.run) {
    try { return await group.run(args.slice(1)); } catch (error) {
      console.error(`quicksilver: ${error.message}`);
      return 1;
    }
  }
  let options, words;
  try {
    ({ values: options, positionals: words } = parseArgs({ args, options: OPTIONS, allowPositionals: true }));
  } catch (error) {
    // Node says after the first sentence how to pass it as a word, which no command here takes.
    console.error(`quicksilver: ${error.message.split(". ")[0]}. \`quicksilver\` lists what there is`);
    return 2;
  }
  let [name, ...rest] = words, run;
  if (options.version) run = TOP.version;
  else if (name === undefined || name === "help") { say(help()); return 0; }
  else if (Object.hasOwn(GROUPS, name) && GROUPS[name].actions) {
    let at = GROUPS[name];
    for (; at.actions; name = `${name} ${rest.shift()}`, at = at.actions[name.split(" ").at(-1)]) {
      if (rest.length === 0 || (options.help && !at.actions[rest[0]]?.actions)) { say(groupHelp(name, at)); return 0; }
      if (!Object.hasOwn(at.actions, rest[0])) { console.error(`quicksilver: ${name} has no ${rest[0]}. \`quicksilver ${name}\` lists what it has`); return 2; }
    }
    run = at.run;
  } else if (!Object.hasOwn(TOP, name)) { console.error(`quicksilver: there is no command ${name}. \`quicksilver\` lists them`); return 2; }
  else if (options.help) { say(name === "serve" ? serveHelp() : TOP_SAYS().join("\n")); return 0; }
  else run = TOP[name];
  try {
    return (await run(options, rest)) ?? 0;
  } catch (error) {
    if (error instanceof Trouble || error.syscall) { console.error(`quicksilver: ${error.message}`); return 1; }
    throw error;
  }
}
