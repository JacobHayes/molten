// The Automations app on a stack of its own, with a stand-in model and the tender, for working on its pages and
// for its checks.
//
//   node templates/automations/dev.mjs       run until stopped, and say the links to open
//
// It starts a fresh install on ports 18072 to 18075 (QUICKSILVER_PORT for others), makes Ada its owner with a forge
// called Home, puts the Automations app and Chores in it, lets the app's agent act across the forge, and gives Ada
// a provider connection that the stand-in harness answers. A browser becomes Ada by a device link, and anybody
// else by an invite link. The data is in a temporary directory that goes when it stops.
//
// `raise(options)` is the same for the tests: `automations.test.mjs` and `e2e.mjs`.
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sealedFor } from "../../system/keys.mjs";
import { seal } from "../../system/sealing.mjs";
import { startStack } from "../../scripts/dev.mjs";
import { atNode, SYSTEM } from "../../system/address.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const code = () => randomBytes(12).toString("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
 * A stack with a forge `home` that has Automations in it, whose agent may act across the forge, and Chores for it to
 * act in, both from the catalog. Answers with the stack, ways to act as a person over the node's API, links for a
 * browser, and `stop`, which also takes the data away. An app is named as `home` has it, or as `<forge>/<app>`.
 *
 * `harness` is the module that stands in for a model, or "none" for no runner. The tender is the stack's own, as
 * on a real install, and `tender: false` starts none.
 */
export async function raise({ port = Number(process.env.QUICKSILVER_PORT ?? 18072), harness = join(root, "e2e/stub-harness.mjs"), tender = true } = {}) {
  for (let p = port; p < port + 4; p++) if (!(await free(p))) throw new Error(`port ${p} is in use`);
  const dir = mkdtempSync(join(tmpdir(), "quicksilver-automations-"));
  const stack = await startStack({ dataDir: dir, port, harness, tender });
  const stop = async () => {
    await stack.stop();
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    const person = (subject, tenant = "home") => stack.token({ subject, tenant });
    const at = (app) => (app.includes("/") ? atNode(...app.split("/")) : atNode(app === SYSTEM ? "" : "home", app));
    async function ask(token, method, path, body, app = SYSTEM) {
      const headers = { Authorization: `Bearer ${token}` };
      if (method === "POST") headers["Idempotency-Key"] = code();
      const answer = await fetch(`${stack.url.node}${at(app)}/${path}`, { method, headers, body: body && JSON.stringify(body) });
      return { ...(await answer.json().catch(() => ({}))), http: answer.status };
    }
    const move = (token, record, id, move, input = {}, app = SYSTEM) => ask(token, "POST", `${record}('${id}')/App.${move}`, input, app);
    const read = (token, record, id, app = SYSTEM) => ask(token, "GET", `${record}('${id}')`, undefined, app);
    const fine = (answer, what) => {
      if (answer.http !== 200) throw new Error(`${what}: ${JSON.stringify(answer)}`);
      return answer;
    };

    const ada = "p-ada";
    fine(await move(person(ada), "Install", "main", "claim", { setup_code: new URL(stack.ownerLink).hash.split("=")[1] }), "the claim");
    const found = async (forge, title) => fine(await move(person(ada), "Forge", forge, "found", { title, name: "Ada" }), "the forge");
    await found("home", "Home");

    /** Wait until a forge has an app in use, with the forge's people as its people. */
    const arrival = (app, forge = "home") => until(`${app} in ${forge}`, async () => {
      const { apps, trouble } = (await read(person(ada), "Forge", forge)).fields;
      if (trouble) throw new Error(trouble);
      return apps.includes(app);
    });
    /** Put an app of the catalog into a forge. */
    async function install(template, { wide = false, forge = "home" } = {}) {
      fine(await move(person(ada), "Forge", forge, "install", { template, wide }), `installing ${template}`);
      await arrival(template, forge);
    }
    /** Deploy an app that somebody of the forge wrote. */
    async function deploy(source, app, forge = "home") {
      const answer = await fetch(`${stack.url.node}/tenants/${forge}/automatons`, { method: "POST", headers: { Authorization: `Bearer ${stack.builderToken(forge)}`, "Idempotency-Key": code() }, body: source });
      if (!answer.ok) throw new Error(`deploying ${app}: ${await answer.text()}`);
      await arrival(app, forge);
    }

    await install("automations", { wide: true });
    await install("chores");

    /** A provider connection of somebody's own, with its secret sealed as a browser seals it. */
    async function connect(subject, { id = `k-${code()}`, secret = "a-secret", title = "Stub One" } = {}) {
      const who = person(subject);
      const service = await until("the runner saying what it offers", async () => (await read(who, "Service", "runner")).fields?.sealing_key && (await read(who, "Service", "runner")).fields);
      const sealed = seal(service.sealing_key, secret, sealedFor(id, "https://example.com"));
      fine(await move(who, "Connection", id, "add", { forge: "home", title, settings: JSON.stringify({ api: "openai-completions", baseUrl: "https://example.com/v1", model: "stub-1" }), sealed }), "the connection");
      return id;
    }
    if (harness !== "none") await connect(ada);

    const ui = `${stack.url.gateway}/apps/quicksilver/ui/`;
    return {
      stack, stop, ada, person, ask, move, read, found, install, deploy, connect,
      /** A link that signs a browser in as somebody who is known already. It works once. */
      async deviceLink(subject) {
        const id = code();
        const secret = code();
        fine(await move(person(subject), "DeviceLink", id, "offer", { code: secret }), "the device link");
        return `${ui}#device=${id}.${secret}`;
      },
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
      setRole: async (subject, role) => fine(await move(person(ada), "Forge", "home", "set_role", { who: subject, role }), "the role"),
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const up = await raise();
  console.log(`Automations is up at ${up.stack.url.gateway}/apps/quicksilver/ui/#/f/home/automations`);
  console.log(`  Be Ada, the owner (works once):  ${await up.deviceLink(up.ada)}`);
  console.log(`  Join as somebody else:           ${await up.inviteLink()}`);
  let stopping = null;
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { stopping ??= up.stop().then(() => process.exit(0)); });
}
