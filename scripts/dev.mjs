// Runs Quicksilver on this machine: a Temper node, what runs the modules of apps for it, the gateway in front of it,
// the MCP connector with the door in front of it, the steward with its courier, the agent runner and the tender of automations.
//
// `startStack` is what `quicksilver serve` (cli/) runs, and what the tests and the end-to-end checks start on a
// directory of their own. `node scripts/dev.mjs <command>` is the same as `quicksilver <command>`, and `quicksilver
// serve` without one.
//
// What the environment says:
//   QUICKSILVER_DATA     where the records, keys and logs are kept. If not given, `.quicksilver/data` in a checkout, and
//                        `~/.local/share/quicksilver` for a released binary
//   QUICKSILVER_PORT     the gateway's port, 18030 if not given. The node, the door and the runner take the next three
//   QUICKSILVER_LISTEN   the address the gateway and the door listen on, 127.0.0.1 if not given. The node, the
//                        connector and the runner are always local
//   QUICKSILVER_URL      the address people open, if it is not http://127.0.0.1:<port>. It is what the owner link has
//   QUICKSILVER_MCP_URL  the address agents from outside come to the door at, which ends in /mcp, if it is not port+2 of the
//                        machine that QUICKSILVER_URL names (or of <listen>, behind a proxy)
//   QUICKSILVER_HARNESS  the module that runs models for the runner, `runner/harness/index.mjs` if not given. `none`
//                        runs no runner
//   QUICKSILVER_RUNS             how many model runs go on at once, 64 if not given (`runner/limits.mjs`)
//   QUICKSILVER_RUNS_PER_FORGE   how many of them in one forge, 48 if not given
//   QUICKSILVER_RUNS_PER_PERSON  how many of them for one person, 24 if not given
//   QUICKSILVER_DECIDES          how many decide calls go on beside them, 16 if not given
//   QUICKSILVER_DECIDE_PROVIDERS  modules that each add a provider of decide calls, with commas between: docs/decide.md
//   QUICKSILVER_SIGN_IN_PORT  the port of 127.0.0.1 that a subscription's sign-in comes back to, 1455 if not given
//   QUICKSILVER_TAILSCALE_SOCKET  where Tailscale's own program listens, if not at /var/run/tailscale/tailscaled.sock
//   QUICKSILVER_OPENAI_AT  an OpenAI to sign in at and ask instead of the real one, for the checks
//   QUICKSILVER_BLOOD    the `blood` that builds a module which an app sends as its source, the one on the PATH if not given
//   QUICKSILVER_NODE_FLAGS  more flags for the node, with spaces between
//   QUICKSILVER_APPLE_APPS    the Quicksilver apps for Apple's systems that may open this server's links, as `<team id>.<bundle
//                             id>`, with commas between: docs/client.md
//   QUICKSILVER_ANDROID_APPS  those for Android, as `<package>=<SHA-256 of its certificate>`
//   QUICKSILVER_APP_URL       where a phone's browser is sent to get the app
//   QUICKSILVER_BINARIES  a folder with packed binaries of this version for other systems (`quicksilver-darwin-arm64.gz`), to
//                        hand to machines besides the one for this system: cli/offer.mjs
//   QUICKSILVER_LOGS     `inherit` sends what they all say to this process's own output, for a journal. If not given it
//                        goes to files under the data's `logs`
//
// Ports. Everything here listens on 127.0.0.1 in 18030-18039 and 18050-18099, and a stack is four ports in a row
// (gateway, node, door, runner). Each line is a default, and the variable that says another first port:
//
//   18030-18033  `quicksilver serve`                                               QUICKSILVER_PORT
//   18034-18038  a `*.test.mjs` started by itself, with the outside service    QUICKSILVER_TEST_PORT,
//                that it stands in for on the last                            QUICKSILVER_TEST_SERVICE_PORT
//   18050-18054  an end-to-end script started by itself, the same way         QUICKSILVER_E2E_PORT
//   18050-18099  what `scripts/check.mjs` runs side by side, five ports for each file, the first that are free
//   18060-18075  an app's own stack, started by hand with `node apps/<app>/dev.mjs`: agent 18060, files 18064,
//                requests 18068, automations 18072                            QUICKSILVER_PORT
//   18100 on     `quicksilver server rehearse`, the first four that are free       --port
import { spawn } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { chmodSync, cpSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { agentsAt, AUDIENCE, call, DEFAULT_PORT, defaultData, ISSUER, kernel, mint, OUTBOUND, release, root, which } from "../cli/install.mjs";
import { offerBinaries } from "../cli/offer.mjs";
import { limitsOf } from "../runner/limits.mjs";
import { clientApps, writeOutside } from "../steward/outside.mjs";
import { atNode, OWN_AT_NODE, SYSTEM, SYSTEM_TENANT, WEBHOOKS } from "../system/address.mjs";
import { buildShell } from "./shell.mjs";

export { SYSTEM };
const RUNNER = "quicksilver-runner";
const STEWARD = "quicksilver-steward";
const COURIER = "quicksilver-courier";
// Whoever builds in a forge with a token that `quicksilver forge token` made.
const BUILDER = "builder";
/** Whom every app lets in besides its people, with what their tokens say they are. */
const PROGRAMS = [BUILDER, COURIER, RUNNER, STEWARD];
const DOOR = "quicksilver-door";

/** A secret kept in a file that only its owner reads, made the first time it is asked for. */
function kept(path, make) {
  if (!existsSync(path)) writeFileSync(path, make(), { mode: 0o600 });
  chmodSync(path, 0o600);
  return readFileSync(path, "utf8").trim();
}

function newSigningKey() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  return Buffer.from(privateKey.export({ format: "jwk" }).d, "base64url").toString("hex").padStart(64, "0");
}

async function until(what, ready, ms = 15_000) {
  const end = Date.now() + ms;
  for (;;) {
    if (await ready().catch(() => false)) return;
    if (Date.now() > end) throw new Error(`${what} did not come up in ${ms} ms`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** Whether something listens on a port of this machine already. */
export const inUse = (port, host) => new Promise((done) => {
  const probe = createServer();
  probe.once("error", (error) => done(error.code === "EADDRINUSE"));
  probe.listen(port, host, () => probe.close(() => done(false)));
});

/** A port of this machine that is free now. */
const freePort = () => new Promise((done, failed) => {
  const probe = createServer().once("error", failed);
  probe.listen(0, "127.0.0.1", () => { const { port } = probe.address(); probe.close(() => done(port)); });
});

/**
 * Start node, gateway, connector and door, deploy the system automaton, and make sure an install that nobody owns has a
 * setup code. Answers with where each of them is, the one-time owner link if the install is unclaimed, a way to
 * mint tokens with the gateway's key, which processes there are, and `stop`.
 */
export async function startStack({
  dataDir = resolve(process.env.QUICKSILVER_DATA ?? defaultData()),
  port = Number(process.env.QUICKSILVER_PORT ?? DEFAULT_PORT),
  listen = process.env.QUICKSILVER_LISTEN ?? "127.0.0.1",
  harness = process.env.QUICKSILVER_HARNESS ?? join(root, "runner/harness/index.mjs"),
  templates = join(root, "apps"),
  // The tender of automations (`apps/automations/tender.mjs`). `false` starts none, and `{ every }` says how
  // often it looks, in milliseconds.
  tender = true,
  // `false` starts no steward, for a check of Quicksilver's own automaton by itself.
  steward: withSteward = true,
  // More flags for the node, as in `--egress-override <egress>=http://127.0.0.1:<port>` for a test.
  nodeFlags = (process.env.QUICKSILVER_NODE_FLAGS ?? "").split(" ").filter(Boolean),
  // Called with a name and a code when one of the processes ends by itself, after the others were stopped.
  onEnd = () => process.exit(1),
} = {}) {
  const { bin, commit } = kernel();
  const limits = limitsOf();
  // Said here, in words: a gateway that finds its port taken stops with nothing a person can read.
  for (const [at, host] of [[port, listen], [port + 1, "127.0.0.1"], [port + 2, listen], [port + 3, "127.0.0.1"]]) {
    if (await inUse(at, host)) throw new Error(`port ${at} is in use, probably by a Quicksilver that is already running. Stop that one, or start this one with --port and the first of four free ports, and with --data and a folder of its own`);
  }
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  mkdirSync(join(dataDir, "logs"), { recursive: true });
  // Built anew at every start, so whoever changes the shell starts this again. A release has it built already.
  const shell = join(dataDir, "shell");
  if (release) {
    rmSync(shell, { recursive: true, force: true });
    cpSync(join(root, "built-shell"), shell, { recursive: true });
  } else await buildShell(shell);
  const offering = offerBinaries(shell);
  const key = kept(join(dataDir, "gateway.key"), newSigningKey);
  // What apps and model connections may reach besides the public internet: `quicksilver outbound list`, or by hand.
  const allow = join(dataDir, OUTBOUND);
  if (!existsSync(allow)) writeFileSync(allow, "");
  const vaultKey = kept(join(dataDir, "vault.key"), () => randomBytes(32).toString("hex"));
  const doorKey = join(dataDir, "door.key");
  kept(doorKey, () => randomBytes(32).toString("hex"));
  const url = { gateway: `http://${listen === "0.0.0.0" ? "127.0.0.1" : listen}:${port}`, node: `http://127.0.0.1:${port + 1}`, mcp: `http://${listen === "0.0.0.0" ? "127.0.0.1" : listen}:${port + 2}/mcp` };

  const agents = agentsAt({ port, listen, url: process.env.QUICKSILVER_URL, mcp: process.env.QUICKSILVER_MCP_URL });
  // What agents from outside are told: by the connector when they come, and by the gateway as a skill to install.
  const apps = clientApps();
  const outside = writeOutside(join(dataDir, "outside"), agents, apps.files);

  const children = [];
  const processes = {}; // name -> pid
  const logFrom = {}; // name -> where in its log file this start begins
  let stopping = false;
  let stop = async () => {
    stopping = true;
    await Promise.all(children.map((c) => new Promise((done) => {
      if (c.exitCode !== null || c.signalCode !== null) return done();
      c.once("exit", done);
      c.kill("SIGTERM");
    })));
  };
  const run = (name, args, env = {}) => {
    const log = process.env.QUICKSILVER_LOGS === "inherit" ? "inherit" : openSync(join(dataDir, "logs", `${name}.log`), "a");
    if (log !== "inherit") logFrom[name] = fstatSync(log).size;
    const command = args[0] === "node" ? process.execPath : join(bin, args[0]);
    const child = spawn(command, args.slice(1), { env: { ...process.env, ...env }, stdio: ["ignore", log, log] });
    child.on("exit", (code) => {
      if (stopping) return;
      console.error(`quicksilver: ${name} stopped (${code}).${log === "inherit" ? "" : ` See ${join(dataDir, "logs", `${name}.log`)}`}`);
      stop().then(() => onEnd(name, code));
    });
    children.push(child);
    processes[name] = child.pid;
  };

  const token = (claims) => mint(key, claims);

  try {
    const pubkeyFile = join(dataDir, "gateway.pub");
    writeFileSync(pubkeyFile, "");
    run("gateway", [
      "temper-blood-gateway", "serve",
      "--temper", url.node, "--issuer", ISSUER, "--audience", AUDIENCE, "--listen", `${listen}:${port}`,
      "--pubkey-out", pubkeyFile,
      // The shell is served as `quicksilver`, which is Quicksilver's own automaton. The rules below call it that too.
      "--dynamic", "--sandbox-pages", "--ui-keep-secs", String(30 * 24 * 60 * 60), "--app", `quicksilver=${SYSTEM_TENANT}/${SYSTEM}`, "--ui", `quicksilver=${shell}`,
      "--sessions", "--own-role", "system",
      // Somebody who is not signed in keeps the name they were given in a public app for as long as this, from each visit.
      "--guest-ttl-secs", String(30 * 24 * 60 * 60),
      // Who is in a tenant: a forge is one, and its record has the tenant's name for its id.
      "--roles-from", "quicksilver/Forge=members",
      // Who is in none, and is let into one app of it: the app's `Share` says so.
      "--app-roles-from", "quicksilver/Share=people",
      "--agent-key", "quicksilver/AgentKey=who,forge",
      // A key for a whole forge: good once an admin approved it, for every app of the forge and for building more.
      "--agent-key-wide", "wide,approved_by",
      // What a person may say their own key's agent is: one that builds, or a program of an app that works elsewhere.
      "--agent-key-kinds", "builder,worker",
      "--device-link", "quicksilver/DeviceLink=redeem,who",
      // Tailscale and passkeys, as the install's record says they are on (docs/signing-in.md).
      "--ways-in", "quicksilver/WayIn=Install/main",
      // "Sign out everywhere": a session of an older epoch than its person's record says is over.
      "--session-epoch", "quicksilver/Person=epoch",
      ...(process.env.QUICKSILVER_TAILSCALE_SOCKET ? ["--tailscale-socket", process.env.QUICKSILVER_TAILSCALE_SOCKET] : []),
      "--runner", RUNNER,
      // What a client asks before anybody signs in (docs/client.md). The gateway adds the server's key and id.
      "--well-known", `quicksilver=${JSON.stringify({ product: "quicksilver", shell: "/apps/quicksilver/ui/", levels: { client: 1 }, ...(apps.said && { apps: apps.said }) })}`,
      "--well-known-dir", outside.wellKnown,
    ], { TEMPER_GATEWAY_KEY_HEX: key });
    await until("the gateway", async () => readFileSync(pubkeyFile, "utf8").trim().length === 130);

    // Runs the WebAssembly that apps bring, such as what checks the webhooks of a service, and those that Quicksilver
    // comes with. The node has it on this machine alone, and it reaches nothing.
    const modules = join(dataDir, "modules");
    mkdirSync(modules, { recursive: true, mode: 0o700 });
    const modulesAt = await freePort();
    run("modules", ["node", join(bin, "wasm_runner.mjs"), "--serve", `127.0.0.1:${modulesAt}`, modules]);
    await until("the runner of modules", async () => (await fetch(`http://127.0.0.1:${modulesAt}/`)).status === 400);
    // With Blood on this machine an app can send a module as its source. Without, it is sent built.
    const found = process.env.QUICKSILVER_BLOOD ?? which("blood");
    // A stand-in that only finds the real one, as mise has them, is no use to the node, which goes by where it leads.
    const blood = found && basename(realpathSync(found)) === "blood" ? found : null;

    run("node", [
      "temper-blood", "serve", "--node", "quicksilver", "--port", String(port + 1), "--data", dataDir,
      "--wasm-dir", modules, "--module-runner-url", `http://127.0.0.1:${modulesAt}/run`, ...(blood ? ["--blood-bin", blood] : []),
      // Who acts in every forge, with the roles their tokens say: the gateway and the setup, and the steward, the
      // courier and the runner, which work in the forges' apps as far as each app lets their role.
      "--installers", "role(system),role(steward),role(courier),role(runner)",
      // Who deploys a new app: an agent of your own with `quicksilver forge token`, an agent that works for an editor or an
      // admin of a forge, in that forge alone, and the steward, which copies templates in.
      "--creators", "role(system),agent_kind(builder),role(steward)",
      // And whoever the agent works for has to be an editor or an admin of the forge when it does.
      "--maker-roles", `${SYSTEM_TENANT}/${SYSTEM}/Forge.members=editor,admin`,
      "--outbound-allow", allow,
      // Nobody outside a forge is told of its apps, whatever an app's source says of itself.
      "--all-private",
      // And somebody who is not signed in reaches the apps that their forge opened to them, while the server lets any
      // be.
      "--public-apps", `${SYSTEM_TENANT}/${SYSTEM}/Forge.public_apps,${SYSTEM_TENANT}/${SYSTEM}/Install/main.public_apps`,
      ...nodeFlags,
    ], {
      TEMPER_JWT_ES256_PUBLIC_KEY: readFileSync(pubkeyFile, "utf8").trim(),
      TEMPER_JWT_AUDIENCE: AUDIENCE,
      TEMPER_JWT_ISSUER: ISSUER,
      TEMPER_VAULT_MASTER_KEY: vaultKey,
    });
    // Agents from outside come to the door, which listens where the gateway does, and the connector is behind it.
    const connector = `127.0.0.1:${await freePort()}`;
    run("mcp", ["unikon-mcp-blood", "serve", "--temper", url.node, "--listen", connector, "--about", outside.about,
      // Where a service outside reaches the hooks that an app declares.
      "--hooks-at", process.env.QUICKSILVER_URL ?? url.gateway]);
    await until("the node", async () => (await fetch(`${url.node}/healthz`)).ok);
    await until("the gateway", async () => (await fetch(`${url.gateway}/healthz`)).ok);

    const system = token({ subject: "quicksilver-setup", roles: ["system"], ttl: 120 });
    await deploySystem(url.node, system, SYSTEM, readFileSync(join(root, "system/quicksilver.blood"), "utf8"));
    // What checks webhooks goes on as it was if its next version is refused, as any app does.
    const behind = await deploySystem(url.node, system, WEBHOOKS, ...webhooks()).then(() => null, (error) => { if (!error.stays) throw error; console.error(`quicksilver: ${error.message}. It stays on version ${error.stays}`); return { version: error.stays, why: error.why }; });
    const code = await installed(url.node, system, behind);
    const ownerLink = code ? `${process.env.QUICKSILVER_URL ?? url.gateway}/apps/quicksilver/ui/#claim=${code}` : null;
    // Nothing that runs beside the node holds the key. Each has tokens that last ten minutes and are written anew
    // every three: the steward one for its role, the courier one for its role, the runner one for its role and one
    // that the gateway takes at /auth/agent and the node for nothing. The tender reads the runner's two.
    const hold = (name) => {
      const dir = join(dataDir, name);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      return { dir, write: (file, made) => {
        writeFileSync(join(dir, `${file}.new`), made, { mode: 0o600 });
        renameSync(join(dir, `${file}.new`), join(dir, file));
      } };
    };
    const steward = hold("steward");
    const runner = hold("runner");
    const door = hold("door");
    const renew = () => {
      // The steward deploys to the forges and gives each app the grant that makes the forge's people its people,
      // which an app lets its admins do.
      steward.write("own.token", token({ subject: STEWARD, roles: ["steward", "admin"], ttl: 600 }));
      // The courier tells apps how what they asked of another app ended, and holds nothing but the role that
      // such apps let make that one move.
      steward.write("courier.token", token({ subject: COURIER, roles: ["courier"], ttl: 600 }));
      // The door makes one move, which says that a program which was let in came back for its next token.
      door.write("own.token", token({ subject: DOOR, roles: ["door"], ttl: 600 }));
      runner.write("own.token", token({ subject: RUNNER, roles: ["runner"], ttl: 600 }));
      runner.write("agents.token", token({ subject: RUNNER, audience: `${AUDIENCE}/runner`, ttl: 600 }));
    };
    renew();
    const renewing = setInterval(renew, 180_000);
    const stopStack = stop;
    stop = async () => { clearInterval(renewing); await stopStack(); };
    run("door", ["node", join(root, "door/main.mjs")], {
      QUICKSILVER_DOOR_LISTEN: `${listen}:${port + 2}`, QUICKSILVER_MCP: `http://${connector}`, QUICKSILVER_MCP_URL: agents, QUICKSILVER_URL: process.env.QUICKSILVER_URL ?? url.gateway,
      QUICKSILVER_GATEWAY: url.gateway, QUICKSILVER_NODE: url.node, QUICKSILVER_DOOR_KEY: doorKey, QUICKSILVER_DOOR_TOKEN: join(door.dir, "own.token"), QUICKSILVER_OUTBOUND_ALLOW: allow,
    });
    await until("the door", async () => (await fetch(url.mcp.replace(/mcp$/, "healthz"))).ok);
    if (withSteward) {
      run("steward", ["node", join(root, "steward/main.mjs")], {
        QUICKSILVER_NODE: url.node, QUICKSILVER_STEWARD_TOKEN: join(steward.dir, "own.token"), QUICKSILVER_COURIER_TOKEN: join(steward.dir, "courier.token"), QUICKSILVER_TEMPLATES: templates, QUICKSILVER_OUTBOUND_ALLOW: allow,
      });
    }
    if (harness !== "none") {
      run("runner", ["node", join(root, "runner/main.mjs")], {
        QUICKSILVER_NODE: url.node, QUICKSILVER_GATEWAY: url.gateway, QUICKSILVER_MCP: `http://${connector}/mcp`, QUICKSILVER_MCP_URL: agents, QUICKSILVER_RUNNER_PORT: String(port + 3),
        QUICKSILVER_RUNNER_TOKENS: runner.dir, QUICKSILVER_HARNESS: resolve(harness),
        QUICKSILVER_OUTBOUND_ALLOW: allow,
      });
      await until("the runner", async () => (await fetch(`http://127.0.0.1:${port + 3}/`)).status === 404);
    }
    // What comes due in a forge's automations is done whether anybody has Quicksilver open or not.
    if (tender) {
      run("tender", ["node", join(root, "apps/automations/tender.mjs")], {
        QUICKSILVER_GATEWAY: url.gateway, QUICKSILVER_RUNNER_TOKENS: runner.dir, ...(tender.every ? { QUICKSILVER_TENDER_EVERY: String(tender.every) } : {}),
      });
    }
    return { url, ownerLink, token, processes, logs: join(dataDir, "logs"), logFrom, kernel: commit, limits: harness === "none" ? undefined : limits, offering, stop: () => stop(), builderToken: (forge) => token({ subject: BUILDER, tenant: forge, agent: "builder", agentKind: "builder", roles: ["admin"], ttl: 3600 }) };
  } catch (error) {
    await stop();
    throw error;
  }
}

/** The automaton that lends every app the ways of signing webhooks that come with Quicksilver, and its modules as they were built. */
function webhooks() {
  const source = readFileSync(join(root, "system/webhooks/webhooks.blood"), "utf8");
  const built = join(root, ".quicksilver/webhooks");
  if (!existsSync(built)) throw new Error("what checks webhooks is not built: run `quicksilver setup`");
  const modules = readdirSync(built).filter((name) => name.endsWith(".wasm")).sort().map((name) => [name, readFileSync(join(built, name))]);
  // The source has the names of the modules alone. With what is in them said too, it is another when one of them is.
  const said = modules.map(([name, bytes]) => `// ${name}: SHA-256 ${createHash("sha256").update(bytes).digest("hex")}\n`).join("");
  return [`${source}${said}`, Object.fromEntries(modules.map(([name, bytes]) => [name, bytes.toString("base64")]))];
}

/** Deploy `source` as an automaton of Quicksilver's own, or as its next version if the node runs another. A refusal has `why`, and the version that it `stays` at if there is one. */
async function deploySystem(node, system, name, source, modules) {
  const status = await call(node, system, "GET", "/status");
  const running = status.body.automatons.find((a) => a.tenant === SYSTEM_TENANT && a.name === name);
  let answer;
  if (!running) {
    answer = await call(node, system, "POST", `/tenants/${SYSTEM_TENANT}/automatons`, modules ? { source, modules } : source);
  } else {
    const versions = await call(node, system, "GET", `${atNode("", name)}/versions`);
    if (versions.body.versions.at(-1).source === source) return;
    answer = await call(node, system, "POST", `${atNode("", name)}/evolve`, { base_version: running.version, source, modules });
  }
  if (answer.status !== 200) {
    const why = [...new Set([answer.body?.error ?? answer.body?.why ?? `the node answered ${answer.status}`, ...(answer.body?.issues ?? []).map((issue) => issue.message)])].join("; ");
    throw Object.assign(new Error(`the node refused the ${running ? "next version of " : ""}${name} that comes with this Quicksilver: ${why}${name === SYSTEM ? ". The records are as they were, and the Quicksilver before this one still starts on them" : ""}`), { why, stays: running?.version });
  }
}

/** Make the install what this start needs it to be, with what is `behind` of the app that checks webhooks. Its setup code while nobody owns it, and null once somebody does. */
async function installed(node, system, behind) {
  const move = async (name, input) => {
    const made = await call(node, system, "POST", `${OWN_AT_NODE}/Install('main')/App.${name}`, input);
    if (made.status !== 200) throw new Error(`the node did not ${name} the install: ${JSON.stringify(made.body)}`);
  };
  const install = await call(node, system, "GET", `${OWN_AT_NODE}/Install('main')`);
  const fields = install.status === 200 ? install.body.fields : { status: "Unclaimed", setup_code: randomBytes(16).toString("hex"), programs: [] };
  if (install.status !== 200) await move("prepare", { setup_code: fields.setup_code });
  if (String([...fields.programs].sort()) !== String(PROGRAMS)) await move("run_by", { programs: PROGRAMS });
  const webhooksApp = `${SYSTEM_TENANT}/${WEBHOOKS}`;
  if (behind) await move("stays_behind", { app: webhooksApp, version: behind.version, why: behind.why.slice(0, 1000) });
  else if (fields.behind?.[webhooksApp]) await move("caught_up", { app: webhooksApp });
  return fields.status === "Unclaimed" ? fields.setup_code : null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { main } = await import("../cli/main.mjs");
  process.exitCode = await main(process.argv.length > 2 ? process.argv.slice(2) : ["serve"]);
}
