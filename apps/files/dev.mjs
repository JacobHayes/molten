// The Files app on a stack of its own, for working on its pages and for its checks.
//
//   node apps/files/dev.mjs       run until stopped, and say the links to open
//
// It starts a fresh install on ports 18064 to 18067 (MOLTEN_PORT says otherwise), makes Ada its owner with a
// forge called Home, and has the forge install Files from the catalog as an admin would under Manage. A browser
// becomes Ada by a device link, and anybody else by an invite link. The data is in a temporary directory that goes when it stops.
//
// `raise(options)` is the same for `e2e.mjs`.
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startStack } from "../../scripts/dev.mjs";
import { atNode, SYSTEM, SYSTEM_TENANT, tenantOf } from "../../system/address.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const code = () => randomBytes(12).toString("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function until(what, look, ms = 30_000) {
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
 * A stack with a forge `home` that has Files in it. Answers with the stack, the app's name (`app`),
 * ways to act as a person over the node's API, links for a browser, and `stop`, which also takes the data away.
 * `templates` are the apps the forge installs besides Files, by the names of their folders.
 */
export async function raise({ port = Number(process.env.MOLTEN_PORT ?? 18064), templates = [] } = {}) {
  for (let p = port; p < port + 4; p++) if (!(await free(p))) throw new Error(`port ${p} is in use`);
  const dir = mkdtempSync(join(tmpdir(), "molten-files-"));
  const stack = await startStack({ dataDir: dir, port, harness: "none", templates: join(root, "apps") });
  const stop = async () => {
    await stack.stop();
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    // Somebody, or an agent of theirs, is what their token says of them. A token is good in one tenant, so each
    // request has one for the app it is for. Molten's own programs bring a role and reach every forge.
    const person = (subject) => ({ subject });
    const token = (who, app = SYSTEM) => stack.token({ ...who, tenant: who.roles ? SYSTEM_TENANT : tenantOf(app === SYSTEM ? "" : "home") });
    /** One request to the node as somebody. `body` is JSON, or bytes with their `type`. */
    async function ask(who, method, path, body, app = SYSTEM, type) {
      const headers = { Authorization: `Bearer ${token(who, app)}` };
      if (method !== "GET") headers["Idempotency-Key"] = code();
      if (type) headers["Content-Type"] = type;
      const raw = typeof body === "string" || body instanceof Uint8Array;
      const answer = await fetch(`${stack.url.node}${atNode(app === SYSTEM ? "" : "home", app)}/${path}`, { method, headers, body: raw ? body : body && JSON.stringify(body) });
      return { ...(await answer.json().catch(() => ({}))), http: answer.status };
    }
    const move = (who, record, id, name, input = {}, app = SYSTEM) => ask(who, "POST", `${record}('${id}')/App.${name}`, input, app);
    const read = (who, record, id, app = SYSTEM) => ask(who, "GET", `${record}('${id}')`, undefined, app);
    const fine = (answer, what) => {
      if (answer.http !== 200) throw new Error(`${what}: ${JSON.stringify(answer)}`);
      return answer;
    };

    const ada = "p-ada";
    fine(await move(person(ada), "Install", "main", "claim", { setup_code: new URL(stack.ownerLink).hash.split("=")[1] }), "the claim");
    await until("the owner's grant", async () => (await move(person(ada), "Forge", "home", "found", { title: "Home", name: "Ada" })).http === 200);

    /** Have the forge install a template, as an admin does under Manage. */
    async function install(template) {
      await until(`the catalog listing ${template}`, async () => (await read(person(ada), "Template", template)).http === 200);
      fine(await move(person(ada), "Forge", "home", "install", { template, wide: false }), `asking for ${template}`);
      await until(`the forge having ${template}`, async () => (await read(person(ada), "Forge", "home")).fields?.apps?.includes(template) && (await ask(person(ada), "GET", "surfaces", undefined, template)).http === 200);
    }
    for (const template of ["files", ...templates]) await install(template);

    const ui = `${stack.url.gateway}/apps/molten/ui/`;
    return {
      stack, stop, app: "files", ada, person, token, ask, move, read, fine, install,
      home: `${ui}#/f/home`,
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
  const up = await raise();
  console.log(`Files is up at ${up.home}/${up.app}`);
  console.log(`  Be Ada, the owner (works once):  ${await up.deviceLink(up.ada)}`);
  console.log(`  Join as a participant:           ${await up.inviteLink()}`);
  console.log(`  Join as a viewer:                ${await up.inviteLink("viewer")}`);
  console.log(`  Join as an editor:               ${await up.inviteLink("editor")}`);
  let stopping = null;
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { stopping ??= up.stop().then(() => process.exit(0)); });
}
