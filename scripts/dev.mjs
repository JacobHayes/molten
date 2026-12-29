// Runs Molten on this machine: a Temper node, the gateway in front of it, the MCP connector, the steward with its
// courier, the agent runner and the tender of automations.
//
//   node scripts/dev.mjs          run until stopped
//   node scripts/dev.mjs token    print a token for an agent of your own that builds apps
//   node scripts/dev.mjs owner-link   print a link that signs a browser in as the install's owner, once and within
//                                 ten minutes, for an owner who has no signed-in browser left. Molten has to be
//                                 running: it is the one last started from this checkout, unless MOLTEN_DATA,
//                                 MOLTEN_PORT and MOLTEN_URL say another
//
// What the environment says:
//   MOLTEN_DATA     where the records, keys and logs are kept. `.molten/data` if not given
//   MOLTEN_PORT     the gateway's port, 18030 if not given. The node, the connector and the runner take the next three
//   MOLTEN_LISTEN   the address the gateway and the connector listen on, 127.0.0.1 if not given. The node and the
//                   runner are always local
//   MOLTEN_URL      the address people open, if it is not http://127.0.0.1:<port>. It is what the owner link has
//   MOLTEN_MCP_URL  the address agents from outside reach the MCP connector at, if it is not http://<listen>:<port+2>/mcp
//   MOLTEN_HARNESS  the module that runs models for the runner, `runner/harness/index.mjs` if not given. `none`
//                   runs no runner
//   MOLTEN_DECIDE_PROVIDERS       modules that each add a provider of decide calls, with commas between: docs/decide.md
//   MOLTEN_ALLOW_KINDS            kinds of connection besides the ones that are on by default, as in `codex,acp`
//   MOLTEN_ALLOW_LOCAL_PROVIDERS  `1` lets a connection name a provider on this machine or its network
//   MOLTEN_NODE_FLAGS  more flags for the node, with spaces between
//   MOLTEN_LOGS     `inherit` sends what they all say to this process's own output, for a journal. If not given it
//                   goes to files under the data's `logs`
//
// The tests and the end-to-end check start the same stack through `startStack`, on a directory of their own.
//
// Ports. Everything here listens on 127.0.0.1 in 18030-18039 and 18050-18099, and a stack is four ports in a row
// (gateway, node, connector, runner). Each line is a default, and the variable that says another first port:
//
//   18030-18033  this script, `mise run dev`                                  MOLTEN_PORT
//   18034-18037  every test of `mise run test`, one after another             MOLTEN_TEST_PORT
//   18038        the outside service that a test stands in for                MOLTEN_TEST_SERVICE_PORT
//   18050-18053  every script of `mise run e2e`, one after another            MOLTEN_E2E_PORT
//   18054        the outside service or provider that one of them stands in for, always the port after the stack
//   18056-18059  `mise run page`                                              MOLTEN_PAGE_PORT
//   18060-18075  an app's own stack, started by hand with `node apps/<app>/dev.mjs`: agent 18060, files 18064,
//                requests 18068, automations 18072                            MOLTEN_PORT
import { execFileSync, spawn } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildShell } from "./shell.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ISSUER = "molten";
const AUDIENCE = "records";
const RUNNER = "molten-runner";
const STEWARD = "molten-steward";
const COURIER = "molten-courier";
/** Where the Molten that was last started from this checkout is, for `owner-link`: `{ data, port, url }`. */
const RUNNING = join(root, ".molten/running.json");
/** The name of Molten's own automaton. The one before it was `molten`, with places where this has forges. */
export const SYSTEM = "molten_system";

/** The kernel that `scripts/kernel.sh` built last: its commit and where its binaries are. */
function kernel() {
  const noted = join(root, ".molten/kernel/current");
  if (!existsSync(noted)) throw new Error("no kernel is built: run `mise run kernel`");
  const commit = readFileSync(noted, "utf8").trim();
  return { commit, bin: join(root, ".molten/kernel", commit, "bin") };
}
const kernelBin = () => kernel().bin;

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
const inUse = (port, host) => new Promise((done) => {
  const probe = createServer();
  probe.once("error", (error) => done(error.code === "EADDRINUSE"));
  probe.listen(port, host, () => probe.close(() => done(false)));
});

/**
 * Start node, gateway and connector, deploy the system automaton, and make sure an install that nobody owns has a
 * setup code. Answers with where each of them is, the one-time owner link if the install is unclaimed, a way to
 * mint tokens with the gateway's key, and `stop`.
 */
export async function startStack({
  dataDir = resolve(process.env.MOLTEN_DATA ?? join(root, ".molten/data")),
  port = Number(process.env.MOLTEN_PORT ?? 18030),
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
} = {}) {
  const bin = kernelBin();
  // Said here, in words: a gateway that finds its port taken stops with nothing a person can read.
  for (const [at, host] of [[port, listen], [port + 1, "127.0.0.1"], [port + 2, listen], [port + 3, "127.0.0.1"]]) {
    if (await inUse(at, host)) throw new Error(`port ${at} is in use, probably by a Molten that is already running. Stop that one, or set MOLTEN_PORT to the first of four free ports for a second one`);
  }
  mkdirSync(join(dataDir, "logs"), { recursive: true });
  // Built anew at every start, so whoever changes the shell starts this again.
  const shell = await buildShell(join(dataDir, "shell"));
  const key = kept(join(dataDir, "gateway.key"), newSigningKey);
  const vaultKey = kept(join(dataDir, "vault.key"), () => randomBytes(32).toString("hex"));
  const url = { gateway: `http://${listen === "0.0.0.0" ? "127.0.0.1" : listen}:${port}`, node: `http://127.0.0.1:${port + 1}`, mcp: `http://${listen === "0.0.0.0" ? "127.0.0.1" : listen}:${port + 2}/mcp` };

  const children = [];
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
    const command = args[0] === "node" ? process.execPath : join(bin, args[0]);
    const child = spawn(command, args.slice(1), { env: { ...process.env, ...env }, stdio: ["ignore", log, log] });
    child.on("exit", (code) => {
      if (stopping) return;
      console.error(`molten: ${name} stopped (${code}).${log === "inherit" ? "" : ` See ${join(dataDir, "logs", `${name}.log`)}`}`);
      stop().then(() => process.exit(1));
    });
    children.push(child);
  };

  /** A token signed with the gateway's key. Whoever holds the key may say anything, so this stays on this machine. */
  const token = ({ subject, roles = [], agent, agentKind, audience = AUDIENCE, ttl = 300 }) => {
    const args = ["token", "--issuer", ISSUER, "--audience", audience, "--subject", subject, "--ttl-secs", String(ttl)];
    for (const role of roles) args.push("--role", role);
    if (agent) args.push("--agent", agent);
    if (agentKind) args.push("--agent-kind", agentKind);
    return execFileSync(join(bin, "temper-blood-gateway"), args, { env: { ...process.env, TEMPER_GATEWAY_KEY_HEX: key }, encoding: "utf8" }).trim();
  };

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
      // Who deploys a new app: an agent of your own with `mise run token`, the runner's agent when it works for an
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
        MOLTEN_GATEWAY: url.gateway, MOLTEN_MCP: url.mcp, MOLTEN_RUNNER_PORT: String(port + 3), MOLTEN_SYSTEM: SYSTEM,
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
    return { url, ownerLink, token, stop: () => stop(), system: SYSTEM, builderToken: () => token({ subject: "builder", agent: "builder", agentKind: "builder", roles: ["admin"], ttl: 3600 }) };
  } catch (error) {
    await stop();
    throw error;
  }
}

async function call(base, token, method, path, body) {
  const headers = { Authorization: `Bearer ${token}` };
  if (method === "POST") headers["Idempotency-Key"] = randomBytes(12).toString("hex");
  const answer = await fetch(`${base}${path}`, { method, headers, body: typeof body === "string" ? body : body && JSON.stringify(body) });
  return { status: answer.status, body: await answer.json().catch(() => null) };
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
  if (process.argv[2] === "token") {
    // Only the key is needed, so the stack may be running or not.
    const key = readFileSync(join(resolve(process.env.MOLTEN_DATA ?? join(root, ".molten/data")), "gateway.key"), "utf8").trim();
    const args = ["token", "--issuer", ISSUER, "--audience", AUDIENCE, "--subject", "builder", "--agent", "builder", "--agent-kind", "builder", "--role", "admin", "--ttl-secs", "3600"];
    process.stdout.write(execFileSync(join(kernelBin(), "temper-blood-gateway"), args, { env: { ...process.env, TEMPER_GATEWAY_KEY_HEX: key }, encoding: "utf8" }));
  } else if (process.argv[2] === "owner-link") {
    // A Molten that a service runs has its data and address from the service, which a terminal does not know. So
    // whatever runs from this checkout says where it is, and what this environment says goes before that.
    const named = process.env.MOLTEN_DATA || process.env.MOLTEN_PORT;
    const running = !named && existsSync(RUNNING) ? JSON.parse(readFileSync(RUNNING, "utf8")) : {};
    const dataDir = resolve(process.env.MOLTEN_DATA ?? running.data ?? join(root, ".molten/data"));
    const port = Number(process.env.MOLTEN_PORT ?? running.port ?? 18030);
    const node = `http://127.0.0.1:${port + 1}`;
    const at = `${process.env.MOLTEN_URL ?? running.url ?? `http://127.0.0.1:${port}`}/apps/molten/ui/`;
    if (!existsSync(join(dataDir, "gateway.key"))) throw new Error(`no Molten has run on ${dataDir}. Start it first (\`mise run dev\`), or name the MOLTEN_DATA and MOLTEN_PORT of the one that runs`);
    const args = ["token", "--issuer", ISSUER, "--audience", AUDIENCE, "--subject", "molten-setup", "--role", "system", "--ttl-secs", "60"];
    const system = execFileSync(join(kernelBin(), "temper-blood-gateway"), args, { env: { ...process.env, TEMPER_GATEWAY_KEY_HEX: readFileSync(join(dataDir, "gateway.key"), "utf8").trim() }, encoding: "utf8" }).trim();
    const install = await call(node, system, "GET", `/automatons/${SYSTEM}/Install('main')`).catch(() => null);
    if (!install) throw new Error(`Molten is not running at ${node}. Start it first (\`mise run dev\`), with the same MOLTEN_DATA and MOLTEN_PORT`);
    if (install.status !== 200) throw new Error(`the install was not read: ${JSON.stringify(install.body)}`);
    if (install.body.fields.status === "Unclaimed") {
      console.log(`Nobody owns this install yet. Open this once to become its owner:\n  ${at}#claim=${install.body.fields.setup_code}`);
    } else {
      const id = randomBytes(12).toString("hex");
      const code = randomBytes(24).toString("hex");
      const made = await call(node, system, "POST", `/automatons/${SYSTEM}/DeviceLink('${id}')/App.offer_for`, { who: install.body.fields.owner, code });
      if (made.status !== 200) throw new Error(`the link was not made: ${JSON.stringify(made.body)}`);
      console.log(`Open this within ten minutes to sign that browser in as the install's owner. It works once:\n  ${at}#device=${id}.${code}`);
    }
  } else {
    const stack = await startStack();
    writeFileSync(RUNNING, `${JSON.stringify({ data: resolve(process.env.MOLTEN_DATA ?? join(root, ".molten/data")), port: Number(process.env.MOLTEN_PORT ?? 18030), url: process.env.MOLTEN_URL })}\n`);
    console.log(`Molten is at ${process.env.MOLTEN_URL ?? stack.url.gateway}/   kernel ${kernel().commit.slice(0, 12)}`);
    console.log(`  agents come to ${process.env.MOLTEN_MCP_URL ?? stack.url.mcp}   the node itself is at ${stack.url.node}`);
    if (stack.ownerLink) console.log(`\nNobody owns this install yet. Open this once to become its owner:\n  ${stack.ownerLink}\n`);
    for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => stack.stop().then(() => process.exit(0)));
  }
}
