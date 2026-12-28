// Runs Molten on this machine: a Temper node, the gateway in front of it, the MCP connector and the agent runner.
//
//   node scripts/dev.mjs          run until stopped
//   node scripts/dev.mjs token    print a token for an agent of your own that builds apps
//
// What the environment says:
//   MOLTEN_DATA     where the records, keys and logs are kept. `.molten/data` if not given
//   MOLTEN_PORT     the gateway's port, 18030 if not given. The node, the connector and the runner take the next three
//   MOLTEN_LISTEN   the address the gateway listens on, 127.0.0.1 if not given. The other three are always local
//   MOLTEN_URL      the address people open, if it is not http://127.0.0.1:<port>. It is what the owner link has
//   MOLTEN_BACKEND  the module that answers for the agent, `runner/claude.mjs` if not given. `none` runs no agent
//   MOLTEN_MODEL    the model that `runner/claude.mjs` asks for
//   MOLTEN_LOGS     `inherit` sends what the four say to this process's own output, for a journal. If not given it
//                   goes to files under the data's `logs`
//
// The tests and the end-to-end check start the same stack through `startStack`, on a directory of their own.
import { execFileSync, spawn } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ISSUER = "molten";
const AUDIENCE = "records";
const RUNNER = "molten-runner";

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

/**
 * Start node, gateway and connector, deploy the system automaton, and make sure an install that nobody owns has a
 * setup code. Answers with where each of them is, the one-time owner link if the install is unclaimed, a way to
 * mint tokens with the gateway's key, and `stop`.
 */
export async function startStack({
  dataDir = resolve(process.env.MOLTEN_DATA ?? join(root, ".molten/data")),
  port = Number(process.env.MOLTEN_PORT ?? 18030),
  listen = process.env.MOLTEN_LISTEN ?? "127.0.0.1",
  backend = process.env.MOLTEN_BACKEND ?? join(root, "runner/claude.mjs"),
} = {}) {
  const bin = kernelBin();
  mkdirSync(join(dataDir, "logs"), { recursive: true });
  const key = kept(join(dataDir, "gateway.key"), newSigningKey);
  const vaultKey = kept(join(dataDir, "vault.key"), () => randomBytes(32).toString("hex"));
  const url = { gateway: `http://${listen === "0.0.0.0" ? "127.0.0.1" : listen}:${port}`, node: `http://127.0.0.1:${port + 1}`, mcp: `http://127.0.0.1:${port + 2}/mcp` };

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
      "--dynamic", "--sandbox-pages", "--ui", `molten=${join(root, "shell")}`,
      "--sessions", "--own-role", "system",
      "--roles-from", "molten/App=place,Place,members", "--building-field", "building",
      "--agent-key", "molten/AgentKey=who",
      // Agents come to the gateway too, which looks at their person's role each time. The connector stays local.
      "--mcp", url.mcp,
      "--device-link", "molten/DeviceLink=redeem,who",
      "--runner", RUNNER,
    ], { TEMPER_GATEWAY_KEY_HEX: key });
    await until("the gateway", async () => readFileSync(pubkeyFile, "utf8").trim().length === 130);

    run("node", [
      "temper-blood", "serve", "--node", "molten", "--port", String(port + 1), "--data", dataDir,
      // Who deploys a new app: an agent of your own with `mise run token`, and the runner's agent for an editor or
      // an admin of a place. A person's own token for an app has such a role too, and the gateway deploys nothing for it.
      "--creators", "role(system),agent_kind(builder),role(admin),role(editor)",
    ], {
      TEMPER_JWT_ES256_PUBLIC_KEY: readFileSync(pubkeyFile, "utf8").trim(),
      TEMPER_JWT_AUDIENCE: AUDIENCE,
      TEMPER_JWT_ISSUER: ISSUER,
      TEMPER_VAULT_MASTER_KEY: vaultKey,
    });
    run("mcp", ["unikon-mcp-blood", "serve", "--temper", url.node, "--listen", `127.0.0.1:${port + 2}`]);
    await until("the node", async () => (await fetch(`${url.node}/healthz`)).ok);
    await until("the gateway", async () => (await fetch(`${url.gateway}/healthz`)).ok);

    const system = token({ subject: "molten-setup", roles: ["system"], ttl: 120 });
    await deploySystem(url.node, system);
    const code = await setupCode(url.node, system);
    const ownerLink = code ? `${process.env.MOLTEN_URL ?? url.gateway}/apps/molten/ui/#claim=${code}` : null;
    if (backend !== "none") {
      // The runner holds no key. It has a token for its role in Molten's own records, and one that the gateway
      // takes at /auth/agent and the node for nothing. Both last ten minutes and are written anew every three.
      const held = join(dataDir, "runner");
      mkdirSync(held, { recursive: true, mode: 0o700 });
      const write = (name, made) => {
        writeFileSync(join(held, `${name}.new`), made, { mode: 0o600 });
        renameSync(join(held, `${name}.new`), join(held, name));
      };
      const renew = () => {
        write("own.token", token({ subject: RUNNER, roles: ["runner"], ttl: 600 }));
        write("agents.token", token({ subject: RUNNER, audience: `${AUDIENCE}/runner`, ttl: 600 }));
      };
      renew();
      const renewing = setInterval(renew, 180_000);
      const stopStack = stop;
      stop = async () => { clearInterval(renewing); await stopStack(); };
      run("runner", ["node", join(root, "runner/main.mjs")], {
        MOLTEN_GATEWAY: url.gateway, MOLTEN_MCP: `${url.gateway}/mcp`, MOLTEN_RUNNER_PORT: String(port + 3),
        MOLTEN_RUNNER_TOKENS: held, MOLTEN_BACKEND: resolve(backend),
      });
      await until("the runner", async () => (await fetch(`http://127.0.0.1:${port + 3}/`)).status === 404);
    }
    return { url, ownerLink, token, stop: () => stop(), builderToken: () => token({ subject: "builder", agent: "builder", agentKind: "builder", roles: ["admin"], ttl: 3600 }) };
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
  const running = status.body.automatons.find((a) => a.name === "molten");
  let answer;
  if (!running) {
    answer = await call(node, system, "POST", "/automatons", source);
  } else {
    const versions = await call(node, system, "GET", "/automatons/molten/versions");
    if (versions.body.versions.at(-1).source === source) return;
    answer = await call(node, system, "POST", "/automatons/molten/evolve", { base_version: running.version, source });
  }
  if (answer.status !== 200) throw new Error(`the node refused system/molten.blood: ${JSON.stringify(answer.body)}`);
}

/** The setup code of an install that nobody owns yet, made now if there is none. Null once it has an owner. */
async function setupCode(node, system) {
  const install = await call(node, system, "GET", "/automatons/molten/Install('main')");
  if (install.status === 200) return install.body.fields.status === "Unclaimed" ? install.body.fields.setup_code : null;
  const code = randomBytes(16).toString("hex");
  const made = await call(node, system, "POST", "/automatons/molten/Install('main')/App.prepare", { setup_code: code });
  if (made.status !== 200) throw new Error(`the node did not prepare the install: ${JSON.stringify(made.body)}`);
  return code;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "token") {
    // Only the key is needed, so the stack may be running or not.
    const key = readFileSync(join(resolve(process.env.MOLTEN_DATA ?? join(root, ".molten/data")), "gateway.key"), "utf8").trim();
    const args = ["token", "--issuer", ISSUER, "--audience", AUDIENCE, "--subject", "builder", "--agent", "builder", "--agent-kind", "builder", "--role", "admin", "--ttl-secs", "3600"];
    process.stdout.write(execFileSync(join(kernelBin(), "temper-blood-gateway"), args, { env: { ...process.env, TEMPER_GATEWAY_KEY_HEX: key }, encoding: "utf8" }));
  } else {
    const stack = await startStack();
    console.log(`Molten is at ${process.env.MOLTEN_URL ?? stack.url.gateway}/   kernel ${kernel().commit.slice(0, 12)}`);
    console.log(`  agents come to ${process.env.MOLTEN_URL ?? stack.url.gateway}/mcp   the node itself is at ${stack.url.node}`);
    if (stack.ownerLink) console.log(`\nNobody owns this install yet. Open this once to become its owner:\n  ${stack.ownerLink}\n`);
    for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => stack.stop().then(() => process.exit(0)));
  }
}
