// Runs Molten on this machine: a Temper node, the gateway in front of it, the MCP connector, the steward with its
// courier, the agent runner and the tender of automations.
//
// `startStack` is what `molten serve` (cli/) runs, and what the tests and the end-to-end checks start on a directory
// of their own. `node scripts/dev.mjs <command>` is the same as `molten <command>`, and `molten serve` without one.
//
// What the environment says:
//   MOLTEN_DATA     where the records, keys and logs are kept. If not given, `.molten/data` in a checkout, and
//                   `~/.local/share/molten` for a released binary
//   MOLTEN_PORT     the gateway's port, 18030 if not given. The node, the connector and the runner take the next three
//   MOLTEN_LISTEN   the address the gateway and the connector listen on, 127.0.0.1 if not given. The node and the
//                   runner are always local
//   MOLTEN_URL      the address people open, if it is not http://127.0.0.1:<port>. It is what the owner link has
//   MOLTEN_MCP_URL  the address agents from outside reach the MCP connector at, if it is not port+2 of the
//                   machine that MOLTEN_URL names (or of <listen>, behind a proxy)
//   MOLTEN_HARNESS  the module that runs models for the runner, `runner/harness/index.mjs` if not given. `none`
//                   runs no runner
//   MOLTEN_DECIDE_PROVIDERS       modules that each add a provider of decide calls, with commas between: docs/decide.md
//   MOLTEN_ALLOW_KINDS            kinds of connection besides the ones that are on by default, as in `codex,acp`
//   MOLTEN_ALLOW_LOCAL_PROVIDERS  `1` lets a connection name a provider on this machine or its network
//   MOLTEN_NODE_FLAGS  more flags for the node, with spaces between
//   MOLTEN_BINARIES  a folder with packed binaries of this version for other systems (`molten-darwin-arm64.gz`), to
//                   hand to machines besides the one for this system: cli/offer.mjs
//   MOLTEN_LOGS     `inherit` sends what they all say to this process's own output, for a journal. If not given it
//                   goes to files under the data's `logs`
//
// Ports. Everything here listens on 127.0.0.1 in 18030-18039 and 18050-18099, and a stack is four ports in a row
// (gateway, node, connector, runner). Each line is a default, and the variable that says another first port:
//
//   18030-18033  `molten serve`                                               MOLTEN_PORT
//   18034-18037  every test of `mise run test`, one after another             MOLTEN_TEST_PORT
//   18038        the outside service that a test stands in for                MOLTEN_TEST_SERVICE_PORT
//   18050-18053  every script of `mise run e2e`, one after another            MOLTEN_E2E_PORT
//   18054        the outside service or provider that one of them stands in for, always the port after the stack
//   18056-18059  `mise run page`                                              MOLTEN_PAGE_PORT
//   18060-18075  an app's own stack, started by hand with `node apps/<app>/dev.mjs`: agent 18060, files 18064,
//                requests 18068, automations 18072                            MOLTEN_PORT
//   18100 on     `molten rehearse`, the first four that are free              --port
import { spawn } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { chmodSync, cpSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { agentsAt, AUDIENCE, call, DEFAULT_PORT, defaultData, ISSUER, kernel, mint, release, root, SYSTEM } from "../cli/install.mjs";
import { offerBinaries } from "../cli/offer.mjs";
import { buildShell } from "./shell.mjs";

export { SYSTEM };
const RUNNER = "molten-runner";
const STEWARD = "molten-steward";
const COURIER = "molten-courier";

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

/**
 * Start node, gateway and connector, deploy the system automaton, and make sure an install that nobody owns has a
 * setup code. Answers with where each of them is, the one-time owner link if the install is unclaimed, a way to
 * mint tokens with the gateway's key, which processes there are, and `stop`.
 */
export async function startStack({
  dataDir = resolve(process.env.MOLTEN_DATA ?? defaultData()),
  port = Number(process.env.MOLTEN_PORT ?? DEFAULT_PORT),
  listen = process.env.MOLTEN_LISTEN ?? "127.0.0.1",
  harness = process.env.MOLTEN_HARNESS ?? join(root, "runner/harness/index.mjs"),
  templates = join(root, "apps"),
  // The tender of automations (`apps/automations/tender.mjs`). `false` starts none, and `{ every }` says how
  // often it looks, in milliseconds.
  tender = true,
  // `false` starts no steward, for a check of Molten's own automaton by itself.
  steward: withSteward = true,
  // More flags for the node, as in `--egress-override <egress>=http://127.0.0.1:<port>` for a test.
  nodeFlags = (process.env.MOLTEN_NODE_FLAGS ?? "").split(" ").filter(Boolean),
  // Called with a name and a code when one of the processes ends by itself, after the others were stopped.
  onEnd = () => process.exit(1),
} = {}) {
  const { bin, commit } = kernel();
  // Said here, in words: a gateway that finds its port taken stops with nothing a person can read.
  for (const [at, host] of [[port, listen], [port + 1, "127.0.0.1"], [port + 2, listen], [port + 3, "127.0.0.1"]]) {
    if (await inUse(at, host)) throw new Error(`port ${at} is in use, probably by a Molten that is already running. Stop that one, or start this one with --port and the first of four free ports, and with --data and a folder of its own`);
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
  const vaultKey = kept(join(dataDir, "vault.key"), () => randomBytes(32).toString("hex"));
  const url = { gateway: `http://${listen === "0.0.0.0" ? "127.0.0.1" : listen}:${port}`, node: `http://127.0.0.1:${port + 1}`, mcp: `http://${listen === "0.0.0.0" ? "127.0.0.1" : listen}:${port + 2}/mcp` };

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
    const log = process.env.MOLTEN_LOGS === "inherit" ? "inherit" : openSync(join(dataDir, "logs", `${name}.log`), "a");
    if (log !== "inherit") logFrom[name] = fstatSync(log).size;
    const command = args[0] === "node" ? process.execPath : join(bin, args[0]);
    const child = spawn(command, args.slice(1), { env: { ...process.env, ...env }, stdio: ["ignore", log, log] });
    child.on("exit", (code) => {
      if (stopping) return;
      console.error(`molten: ${name} stopped (${code}).${log === "inherit" ? "" : ` See ${join(dataDir, "logs", `${name}.log`)}`}`);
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
      "--dynamic", "--sandbox-pages", "--ui", `molten=${shell}`,
      "--sessions", "--own-role", "system",
      "--roles-from", `${SYSTEM}/App=forge,Forge,members`, "--building-field", "building",
      "--agent-key", `${SYSTEM}/AgentKey=who`,
      // A key for a whole forge: good once an admin approved it, for what the forge reaches at each request.
      "--agent-key-wide", "wide,approved_by,reach",
      // What a person may say their own key's agent is: one that builds, or a program of an app that works elsewhere.
      "--agent-key-kinds", "builder,worker",
      "--device-link", `${SYSTEM}/DeviceLink=redeem,who`,
      "--runner", RUNNER,
    ], { TEMPER_GATEWAY_KEY_HEX: key });
    await until("the gateway", async () => readFileSync(pubkeyFile, "utf8").trim().length === 130);

    run("node", [
      "temper-blood", "serve", "--node", "molten", "--port", String(port + 1), "--data", dataDir,
      // Who deploys a new app: an agent of your own with `molten token`, the runner's agent when it works for an
      // editor or an admin of a forge, and the steward, which copies templates in.
      "--creators", "role(system),agent_kind(builder),role(steward)",
      ...nodeFlags,
    ], {
      TEMPER_JWT_ES256_PUBLIC_KEY: readFileSync(pubkeyFile, "utf8").trim(),
      TEMPER_JWT_AUDIENCE: AUDIENCE,
      TEMPER_JWT_ISSUER: ISSUER,
      TEMPER_VAULT_MASTER_KEY: vaultKey,
    });
    // The connector listens where the gateway does: agents from outside come to it with a key of their person's.
    run("mcp", ["unikon-mcp-blood", "serve", "--temper", url.node, "--listen", `${listen}:${port + 2}`]);
    await until("the node", async () => (await fetch(`${url.node}/healthz`)).ok);
    await until("the gateway", async () => (await fetch(`${url.gateway}/healthz`)).ok);

    const system = token({ subject: "molten-setup", roles: ["system"], ttl: 120 });
    await deploySystem(url.node, system);
    await carryOver(url.node, system);
    const code = await setupCode(url.node, system);
    const ownerLink = code ? `${process.env.MOLTEN_URL ?? url.gateway}/apps/molten/ui/#claim=${code}` : null;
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
    const renew = () => {
      // The steward gives each app of a forge the grant that makes the forge's people its people, which takes a
      // role that the app lets give grants.
      steward.write("own.token", token({ subject: STEWARD, roles: ["steward", "admin"], ttl: 600 }));
      // The courier tells apps how what they asked of another app ended, and holds nothing but the role that
      // such apps let make that one move.
      steward.write("courier.token", token({ subject: COURIER, roles: ["courier"], ttl: 600 }));
      runner.write("own.token", token({ subject: RUNNER, roles: ["runner"], ttl: 600 }));
      runner.write("agents.token", token({ subject: RUNNER, audience: `${AUDIENCE}/runner`, ttl: 600 }));
    };
    renew();
    const renewing = setInterval(renew, 180_000);
    const stopStack = stop;
    stop = async () => { clearInterval(renewing); await stopStack(); };
    if (withSteward) {
      run("steward", ["node", join(root, "steward/main.mjs")], {
        MOLTEN_NODE: url.node, MOLTEN_SYSTEM: SYSTEM, MOLTEN_STEWARD_TOKEN: join(steward.dir, "own.token"), MOLTEN_COURIER_TOKEN: join(steward.dir, "courier.token"), MOLTEN_TEMPLATES: templates,
      });
    }
    if (harness !== "none") {
      run("runner", ["node", join(root, "runner/main.mjs")], {
        MOLTEN_GATEWAY: url.gateway, MOLTEN_MCP: url.mcp, MOLTEN_MCP_URL: agentsAt({ port, listen, url: process.env.MOLTEN_URL, mcp: process.env.MOLTEN_MCP_URL }), MOLTEN_RUNNER_PORT: String(port + 3), MOLTEN_SYSTEM: SYSTEM,
        MOLTEN_RUNNER_TOKENS: runner.dir, MOLTEN_RUNNER_KEY: join(runner.dir, "sealing.key"), MOLTEN_HARNESS: resolve(harness),
      });
      await until("the runner", async () => (await fetch(`http://127.0.0.1:${port + 3}/`)).status === 404);
    }
    // What comes due in a forge's automations is done whether anybody has Molten open or not.
    if (tender) {
      run("tender", ["node", join(root, "apps/automations/tender.mjs")], {
        MOLTEN_GATEWAY: url.gateway, MOLTEN_SYSTEM: SYSTEM, MOLTEN_RUNNER_TOKENS: runner.dir, ...(tender.every ? { MOLTEN_TENDER_EVERY: String(tender.every) } : {}),
      });
    }
    return { url, ownerLink, token, processes, logFrom, kernel: commit, offering, stop: () => stop(), system: SYSTEM, builderToken: () => token({ subject: "builder", agent: "builder", agentKind: "builder", roles: ["admin"], ttl: 3600 }) };
  } catch (error) {
    await stop();
    throw error;
  }
}

/** Deploy `system/molten.blood`, or its next version if the node runs another source. A refusal stops the start. */
async function deploySystem(node, system) {
  const source = readFileSync(join(root, "system/molten.blood"), "utf8");
  const status = await call(node, system, "GET", "/status");
  const running = status.body.automatons.find((a) => a.name === SYSTEM);
  let answer;
  if (!running) {
    answer = await call(node, system, "POST", "/automatons", source);
  } else {
    const versions = await call(node, system, "GET", `/automatons/${SYSTEM}/versions`);
    if (versions.body.versions.at(-1).source === source) return;
    answer = await call(node, system, "POST", `/automatons/${SYSTEM}/evolve`, { base_version: running.version, source });
  }
  if (answer.status !== 200) throw new Error(`the node refused system/molten.blood: ${JSON.stringify(answer.body)}`);
}

/**
 * An install from before forges kept its records in an automaton called `molten`, whose record types the node
 * renames for nobody. So who owns the install, and each place with its people and the names of its apps, are
 * brought over into forges of the same ids, and the old automaton is retired. What people asked the agent,
 * invites, device links and agents' keys stay behind. Every step may be made again after a start that fell.
 */
async function carryOver(node, system) {
  const old = "molten";
  const status = await call(node, system, "GET", "/status");
  const running = status.body.automatons.find((a) => a.name === old);
  if (!running) return;
  const fine = (answer, what) => { if (answer.status !== 200) throw new Error(`bringing the install over: ${what}: ${JSON.stringify(answer.body)}`); return answer.body; };
  // The old policy let nobody read every place or retire the automaton. Its next version lets the service.
  const versions = fine(await call(node, system, "GET", `/automatons/${old}/versions`), "the old source was not read");
  const was = versions.versions.at(-1).source;
  const lets = '@temper.statement("permit role(system) on Place read *")\n@temper.statement("permit role(system) on automaton delete")\n';
  if (!was.includes(lets)) {
    const first = was.indexOf("@temper.statement(");
    fine(await call(node, system, "POST", `/automatons/${old}/evolve`, { base_version: running.version, source: was.slice(0, first) + lets + was.slice(first) }), "the old automaton did not take its last version");
  }
  const made = (answer) => answer.status === 200 || answer.status === 409;
  const install = await call(node, system, "GET", `/automatons/${old}/Install('main')`);
  if (install.status === 200 && install.body.fields.status === "Claimed") {
    const kept = await call(node, system, "GET", `/automatons/${SYSTEM}/Install('main')`);
    if (kept.status !== 200) fine(await call(node, system, "POST", `/automatons/${SYSTEM}/Install('main')/App.restore`, { owner: install.body.fields.owner }), "the owner was not kept");
  }
  let page = "Place?$top=500";
  while (page) {
    const said = fine(await call(node, system, "GET", `/automatons/${old}/tdata/${page}`), "the places were not read");
    for (const place of said.rows) {
      const { title, members, names, apps = [], offered = [] } = place.fields;
      const at = `/automatons/${SYSTEM}/Forge('${encodeURIComponent(place.id)}')`;
      if ((await call(node, system, "GET", at)).status === 200) continue;
      const carried = await call(node, system, "POST", `${at}/App.carry`, { title, members, names, offered: [...new Set([...apps, ...offered])] });
      if (!made(carried)) fine(carried, `${title} was not brought over`);
    }
    page = said.next ? `Place${said.next}&$top=500` : null;
  }
  fine(await call(node, system, "DELETE", `/automatons/${old}`), "the old automaton was not retired");
  console.error("molten: brought the install over from places to forges");
}

/** The setup code of an install that nobody owns yet, made now if there is none. Null once it has an owner. */
async function setupCode(node, system) {
  const install = await call(node, system, "GET", `/automatons/${SYSTEM}/Install('main')`);
  if (install.status === 200) return install.body.fields.status === "Unclaimed" ? install.body.fields.setup_code : null;
  const code = randomBytes(16).toString("hex");
  const made = await call(node, system, "POST", `/automatons/${SYSTEM}/Install('main')/App.prepare`, { setup_code: code });
  if (made.status !== 200) throw new Error(`the node did not prepare the install: ${JSON.stringify(made.body)}`);
  return code;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { main } = await import("../cli/main.mjs");
  process.exitCode = await main(process.argv.length > 2 ? process.argv.slice(2) : ["start"]);
}
