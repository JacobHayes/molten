// The Agent app on a stack of its own, with a stand-in model, for working on its pages and for its checks.
//
//   node templates/agent/dev.mjs       run until stopped, and say the links to open
//   QUICKSILVER_AGENT_REAL=1 node templates/agent/dev.mjs
//                                 the same with the real harness and no connection: be Ada, and connect a model
//                                 under Settings (Claude Code uses this machine's sign-in)
//
// It starts a fresh install on ports 18060 to 18063 (QUICKSILVER_PORT says another first one), makes Ada its owner
// with a forge called Home, and gives Ada a provider connection that the stand-in harness answers. The forge has the
// Agent app that the steward gives every forge, in the shell's chat slot. A browser becomes Ada by a device link, and
// anybody else by an invite link. The data is in a temporary directory that goes when it stops.
//
// `raise(options)` is the same for the tests: `agent.test.mjs` and `e2e.mjs`.
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { OUTBOUND } from "../../cli/install.mjs";
import { sealedFor } from "../../system/keys.mjs";
import { seal } from "../../system/sealing.mjs";
import { startStack } from "../../scripts/dev.mjs";
import { atNode, SYSTEM, SYSTEM_TENANT, tenantOf } from "../../system/address.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const code = () => randomBytes(12).toString("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const manifest = JSON.parse(readFileSync(join(here, "app.json"), "utf8"));

export async function until(what, look, ms = 20_000) {
  for (const end = Date.now() + ms; ;) {
    const seen = await look();
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`${what} did not happen`);
    await sleep(50);
  }
}

const free = (port) => new Promise((done) => {
  const server = createServer();
  server.once("error", () => done(false));
  server.listen(port, "127.0.0.1", () => server.close(() => done(true)));
});

/**
 * A stack with a forge `home`, which has the Agent app from the steward. Answers with the stack, ways to act as a
 * person over the node's API, links for a browser, and `stop`, which also takes the data away.
 *
 * `harness` is the module that stands in for a model, or "none" for no runner. `chores` adds the Chores app, for an
 * agent to act in, `palette` the Palette app, which has a page and no widget, and `files` the Files app. `reaches` are
 * addresses that this stack lists as ones its connections may reach. `connected` gives Ada a provider connection.
 */
export async function raise({ port = Number(process.env.QUICKSILVER_PORT ?? 18060), harness = join(here, "dev-harness.mjs"), chores = false, palette = false, files = false, reaches = [], connected = true } = {}) {
  for (let p = port; p < port + 4; p++) if (!(await free(p))) throw new Error(`port ${p} is in use`);
  const dir = mkdtempSync(join(tmpdir(), "quicksilver-agent-"));
  writeFileSync(join(dir, OUTBOUND), reaches.map((address) => `${address}\n`).join(""));
  const stack = await startStack({ dataDir: dir, port, harness });
  const stop = async () => {
    await stack.stop();
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    // Somebody, or an agent of theirs, is what their token says of them. A token is good in one tenant, so each
    // request has one for the app it is for. Quicksilver's own programs bring a role and reach every forge.
    const person = (subject) => ({ subject });
    const token = (who, app = SYSTEM) => stack.token({ ...who, tenant: who.roles ? SYSTEM_TENANT : tenantOf(app === SYSTEM ? "" : "home") });
    async function ask(who, method, path, body, app = SYSTEM) {
      const headers = { Authorization: `Bearer ${token(who, app)}` };
      if (method === "POST") headers["Idempotency-Key"] = code();
      const answer = await fetch(`${stack.url.node}${atNode(app === SYSTEM ? "" : "home", app)}/${path}`, { method, headers, body: body && JSON.stringify(body) });
      return { ...(await answer.json().catch(() => ({}))), http: answer.status };
    }
    const move = (who, record, id, move, input = {}, app = SYSTEM) => ask(who, "POST", `${record}('${id}')/App.${move}`, input, app);
    const read = (who, record, id, app = SYSTEM) => ask(who, "GET", `${record}('${id}')`, undefined, app);
    const fine = (answer, what) => {
      if (answer.http !== 200) throw new Error(`${what}: ${JSON.stringify(answer)}`);
      return answer;
    };

    const ada = "p-ada";
    fine(await move(person(ada), "Install", "main", "claim", { setup_code: new URL(stack.ownerLink).hash.split("=")[1] }), "the claim");
    fine(await move(person(ada), "Forge", "home", "found", { title: "Home", name: "Ada" }), "the forge");

    await until("the steward giving the forge its Agent app", async () => (await read(person(ada), "Forge", "home")).fields?.slots?.[manifest.fills.slot] === `agent/${manifest.fills.page}`, 60_000);
    for (const template of [...(palette ? ["palette"] : []), ...(chores ? ["chores"] : []), ...(files ? ["files"] : [])]) {
      await until(`the catalog listing ${template}`, async () => (await read(person(ada), "Template", template)).http === 200);
      fine(await move(person(ada), "Forge", "home", "install", { template, wide: false }), `asking for ${template}`);
      await until(`${template} coming into the forge`, async () => (await read(person(ada), "Forge", "home")).fields.apps.includes(template));
    }

    /** A provider connection of somebody's own, with its secret sealed as a browser seals it. The stand-in model says what the key is called when it is asked who pays. */
    async function connect(subject, { id = `k-${code()}`, secret = "a-secret", title = "Stub One", baseUrl = "https://example.com/v1" } = {}) {
      const who = person(subject);
      const service = await until("the runner saying what it offers", async () => (await read(who, "Service", "runner")).fields?.sealing_key && (await read(who, "Service", "runner")).fields);
      const sealed = seal(service.sealing_key, secret, sealedFor(id, baseUrl));
      fine(await move(who, "Connection", id, "add", { forge: "home", title, settings: JSON.stringify({ api: "openai-completions", baseUrl, model: "stub-1" }), sealed }), "the connection");
      return id;
    }
    if (connected && harness !== "none") await connect(ada);

    const ui = `${stack.url.gateway}/apps/quicksilver/ui/`;
    return {
      stack, stop, ada, person, token, ask, move, read, connect,
      /** A link that signs a browser in as somebody who is known already. It works once. */
      async deviceLink(subject) {
        const id = code();
        const secret = code();
        fine(await move(person(subject), "DeviceLink", id, "offer", { code: secret }), "the device link");
        return `${ui}#device=${id}.${secret}`;
      },
      /** A link that lets a browser that is nobody yet into the forge. */
      async inviteLink(role = "participant") {
        const secret = code();
        fine(await move(person(ada), "Forge", "home", "invite", { code: secret, role }), "the invite");
        return `${ui}#join=home.${secret}`;
      },
      /** Somebody who is in the forge without a browser: for the tests of who may do what. */
      async join(subject, name, role = "participant") {
        const secret = code();
        fine(await move(person(ada), "Forge", "home", "invite", { code: secret, role }), "the invite");
        fine(await move(person(subject), "Forge", "home", "join", { code: secret, name }), "the joining");
      },
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const real = !!process.env.QUICKSILVER_AGENT_REAL;
  const up = await raise({ chores: true, ...(real ? { harness: join(root, "runner/harness/index.mjs"), connected: false } : {}) });
  console.log(`The Agent app is up at ${up.stack.url.gateway}/apps/quicksilver/ui/`);
  console.log(`  Be Ada, the owner (works once):  ${await up.deviceLink(up.ada)}`);
  console.log(`  Join as somebody else:           ${await up.inviteLink()}`);
  let stopping = null;
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { stopping ??= up.stop().then(() => process.exit(0)); });
}
